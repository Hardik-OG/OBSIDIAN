const { withAppBuildGradle } = require("expo/config-plugins");

function findBlockEnd(source, openingBrace) {
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let index = openingBrace; index < source.length; index += 1) {
    const current = source[index];
    const next = source[index + 1];

    if (lineComment) {
      if (current === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (current === "*" && next === "/") {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (current === "\\") escaped = true;
      else if (current === quote) quote = null;
      continue;
    }
    if (current === "/" && next === "/") {
      lineComment = true;
      index += 1;
      continue;
    }
    if (current === "/" && next === "*") {
      blockComment = true;
      index += 1;
      continue;
    }
    if (current === "'" || current === '"') {
      quote = current;
      continue;
    }
    if (current === "{") depth += 1;
    if (current === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  throw new Error("Could not find the end of an Android Gradle configuration block.");
}

function configureAndroidSigning(contents) {
  const marker = "// OBSIDIAN_RELEASE_SIGNING_CONFIG";
  if (contents.includes(marker)) return contents;

  const signingStart = contents.indexOf("signingConfigs {");
  const buildTypesStart = contents.indexOf("buildTypes {");
  if (signingStart < 0 || buildTypesStart < 0) {
    throw new Error("Expo's generated Android Gradle signing blocks were not found.");
  }

  const signingOpen = contents.indexOf("{", signingStart);
  const signingClose = findBlockEnd(contents, signingOpen);
  const signingConfig = `
        release {
            ${marker}
            def hasReleaseCredentials = project.hasProperty('OBSIDIAN_RELEASE_STORE_FILE') &&
                    project.hasProperty('OBSIDIAN_RELEASE_STORE_PASSWORD') &&
                    project.hasProperty('OBSIDIAN_RELEASE_KEY_ALIAS') &&
                    project.hasProperty('OBSIDIAN_RELEASE_KEY_PASSWORD')
            def signingRequired = (project.findProperty('OBSIDIAN_RELEASE_SIGNING_REQUIRED') ?: 'false').toString().toBoolean()
            if (hasReleaseCredentials) {
                storeFile file(project.property('OBSIDIAN_RELEASE_STORE_FILE').toString())
                storePassword project.property('OBSIDIAN_RELEASE_STORE_PASSWORD').toString()
                keyAlias project.property('OBSIDIAN_RELEASE_KEY_ALIAS').toString()
                keyPassword project.property('OBSIDIAN_RELEASE_KEY_PASSWORD').toString()
            } else if (signingRequired) {
                throw new GradleException('Persistent OBSIDIAN release signing credentials are required.')
            }
        }
`;
  const signingCloseLine = contents.lastIndexOf("\n", signingClose) + 1;
  contents = `${contents.slice(0, signingCloseLine)}${signingConfig}${contents.slice(signingCloseLine)}`;

  const updatedBuildTypesStart = contents.indexOf("buildTypes {");
  const buildTypesOpen = contents.indexOf("{", updatedBuildTypesStart);
  const buildTypesClose = findBlockEnd(contents, buildTypesOpen);
  const releaseStart = contents.indexOf("release {", buildTypesOpen);
  if (releaseStart < 0 || releaseStart > buildTypesClose) {
    throw new Error("Expo's generated Android release build type was not found.");
  }
  const releaseOpen = contents.indexOf("{", releaseStart);
  const releaseClose = findBlockEnd(contents, releaseOpen);
  const releaseBlock = contents.slice(releaseOpen, releaseClose + 1);
  const debugSigning = "signingConfig signingConfigs.debug";
  if (!releaseBlock.includes(debugSigning)) {
    throw new Error("The generated Android release build type did not have the expected signing fallback.");
  }
  const conditionalSigning = `def hasReleaseCredentials = project.hasProperty('OBSIDIAN_RELEASE_STORE_FILE') &&
                    project.hasProperty('OBSIDIAN_RELEASE_STORE_PASSWORD') &&
                    project.hasProperty('OBSIDIAN_RELEASE_KEY_ALIAS') &&
                    project.hasProperty('OBSIDIAN_RELEASE_KEY_PASSWORD')
            def signingRequired = (project.findProperty('OBSIDIAN_RELEASE_SIGNING_REQUIRED') ?: 'false').toString().toBoolean()
            if (hasReleaseCredentials) {
                signingConfig signingConfigs.release
            } else if (signingRequired) {
                throw new GradleException('Persistent OBSIDIAN release signing credentials are required.')
            } else {
                signingConfig signingConfigs.debug
            }`;
  const replacement = releaseBlock.replace(debugSigning, conditionalSigning);
  return `${contents.slice(0, releaseOpen)}${replacement}${contents.slice(releaseClose + 1)}`;
}

function withAndroidReleaseSigning(config) {
  return withAppBuildGradle(config, (modConfig) => {
    if (modConfig.modResults.language !== "groovy") {
      throw new Error("OBSIDIAN release signing currently expects Expo's Groovy Android build file.");
    }
    modConfig.modResults.contents = configureAndroidSigning(modConfig.modResults.contents);
    return modConfig;
  });
}

module.exports = ({ config }) => {
  const version = process.env.OBSIDIAN_RELEASE_VERSION || config.version;
  const rawVersionCode = process.env.OBSIDIAN_RELEASE_VERSION_CODE;
  const versionCode = rawVersionCode === undefined
    ? (config.android?.versionCode ?? 1)
    : Number(rawVersionCode);
  if (!Number.isSafeInteger(versionCode) || versionCode < 1) {
    throw new Error("OBSIDIAN_RELEASE_VERSION_CODE must be a positive integer.");
  }

  return withAndroidReleaseSigning({
    ...config,
    version,
    android: { ...config.android, versionCode },
  });
};
