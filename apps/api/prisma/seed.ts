import { prisma } from "../src/lib/prisma.js";

const exerciseCatalogue = [
  { slug: "lat-pulldown", name: "Lat Pulldown", primaryMuscles: ["Lats"], secondaryMuscles: ["Biceps", "Upper back"], equipment: "Cable" },
  { slug: "seated-row", name: "Seated Cable Row", primaryMuscles: ["Mid back"], secondaryMuscles: ["Lats", "Biceps"], equipment: "Cable" },
  { slug: "face-pull", name: "Face Pull", primaryMuscles: ["Rear delts"], secondaryMuscles: ["Traps", "Rotator cuff"], equipment: "Cable" },
  { slug: "db-curl", name: "Dumbbell Curl", primaryMuscles: ["Biceps"], secondaryMuscles: ["Forearms"], equipment: "Dumbbell" },
  { slug: "bench-press", name: "Barbell Bench Press", primaryMuscles: ["Chest"], secondaryMuscles: ["Triceps", "Front delts"], equipment: "Barbell" },
  { slug: "squat", name: "Barbell Back Squat", primaryMuscles: ["Quads"], secondaryMuscles: ["Glutes", "Core"], equipment: "Barbell" },
  { slug: "incline-db-press", name: "Incline Dumbbell Press", primaryMuscles: ["Upper chest"], secondaryMuscles: ["Triceps", "Front delts"], equipment: "Dumbbell" },
  { slug: "overhead-press", name: "Overhead Press", primaryMuscles: ["Shoulders"], secondaryMuscles: ["Triceps", "Core"], equipment: "Barbell" },
  { slug: "rdl", name: "Romanian Deadlift", primaryMuscles: ["Hamstrings"], secondaryMuscles: ["Glutes", "Back"], equipment: "Barbell" },
  { slug: "leg-press", name: "Leg Press", primaryMuscles: ["Quads"], secondaryMuscles: ["Glutes"], equipment: "Machine" },
  { slug: "calf-raise", name: "Standing Calf Raise", primaryMuscles: ["Calves"], secondaryMuscles: [], equipment: "Machine" },
  { slug: "plank", name: "Plank", primaryMuscles: ["Core"], secondaryMuscles: ["Shoulders"], equipment: "Bodyweight" }
];

async function main() {
  for (const exercise of exerciseCatalogue) {
    await prisma.exercise.upsert({
      where: { slug: exercise.slug },
      update: exercise,
      create: exercise,
    });
  }
  console.log(`Seeded ${exerciseCatalogue.length} OBSIDIAN exercises.`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
