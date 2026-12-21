import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWorkoutPayload,
  createWorkoutDraft,
  lastExercisePerformance,
  nextScheduledWorkout,
  summarizeWorkout,
} from "./workout-plan.ts";

const exercise = (id, slug, order, targetSets, repMin = 8, repMax = 12) => ({
  id,
  order,
  targetSets,
  repMin,
  repMax,
  restSeconds: 90,
  exercise: { id: `exercise-${slug}`, slug, name: slug, equipment: "Barbell" },
});

const plan = {
  id: "plan-1",
  name: "Strength Plan",
  days: [
    { id: "day-empty", weekday: 1, title: "Recovery", exercises: [] },
    { id: "day-next", weekday: 3, title: "Lower", exercises: [exercise("planned-2", "squat", 1, 2)] },
    { id: "day-today", weekday: 2, title: "Upper", exercises: [exercise("planned-1", "bench-press", 0, 3, 6, 10)] },
  ],
};

test("selects today's configured session, otherwise the next non-empty scheduled day", () => {
  assert.equal(nextScheduledWorkout(plan, 2).day.id, "day-today");
  assert.deepEqual(nextScheduledWorkout(plan, 1), { day: plan.days[2], daysAway: 1 });
  assert.equal(nextScheduledWorkout({ ...plan, days: [plan.days[0]] }, 1), null);
});

test("creates a draft in planned order with configured set and rep targets", () => {
  const draft = createWorkoutDraft(plan, plan.days[2], "2026-12-20T10:00:00.000Z", "retry-key-123456789");
  assert.equal(draft.planId, "plan-1");
  assert.equal(draft.exercises[0].planned.exercise.slug, "bench-press");
  assert.deepEqual(draft.exercises[0].sets.map((set) => set.reps), ["6", "6", "6"]);
  assert.equal(draft.requestKey, "retry-key-123456789");
});

test("builds a plan-associated multi-set request and numbers an added set sequentially", () => {
  const draft = createWorkoutDraft(plan, plan.days[2], "2026-12-20T10:00:00.000Z", "retry-key-123456789");
  draft.exercises[0].sets.push({ reps: "8", weightKg: "60.5", completed: true });
  draft.exercises[0].sets[0] = { reps: "7", weightKg: "60", completed: true };
  const payload = buildWorkoutPayload(draft, "2026-12-20T10:45:00.000Z");
  assert.equal(payload.planId, "plan-1");
  assert.equal(payload.exercises[0].exerciseSlug, "bench-press");
  assert.deepEqual(payload.exercises[0].sets.map((set) => set.setNumber), [1, 2, 3, 4]);
  assert.deepEqual(payload.exercises[0].sets[0], { setNumber: 1, reps: 7, weightKg: 60, completed: true });
  assert.equal(payload.exercises[0].sets[3].weightKg, 60.5);
});

test("seeds a new workout with the latest completed weight for each exercise", () => {
  const history = [
    {
      id: "newer",
      title: "Upper",
      startedAt: "2026-12-19T10:00:00.000Z",
      finishedAt: "2026-12-19T11:00:00.000Z",
      exercises: [
        { exercise: { slug: "bench-press", name: "Bench Press" }, sets: [
          { setNumber: 1, reps: 8, weightKg: 60, completed: true },
          { setNumber: 2, reps: 6, weightKg: 62.5, completed: true },
          { setNumber: 3, reps: 0, weightKg: 70, completed: false },
        ] },
      ],
    },
    {
      id: "older",
      title: "Upper",
      startedAt: "2026-12-12T10:00:00.000Z",
      finishedAt: "2026-12-12T11:00:00.000Z",
      exercises: [
        { exercise: { slug: "row", name: "Row" }, sets: [
          { setNumber: 1, reps: 10, weightKg: 40, completed: true },
        ] },
      ],
    },
  ];
  assert.deepEqual(lastExercisePerformance(history, "bench-press"), {
    weightKg: 62.5,
    reps: 6,
    sessionStartedAt: "2026-12-19T10:00:00.000Z",
  });
  const withRow = { ...plan, days: [{ ...plan.days[2], exercises: [exercise("row", "row", 0, 2)] }] };
  const draft = createWorkoutDraft(withRow, withRow.days[0], "2026-12-20T10:00:00.000Z", "retry-key-123456789", history);
  assert.deepEqual(draft.exercises[0].sets.map((set) => set.weightKg), ["40", "40"]);
});

test("rejects invalid completed reps and summarizes persisted workout values", () => {
  const draft = createWorkoutDraft(plan, plan.days[2], "2026-12-20T10:00:00.000Z", "retry-key-123456789");
  draft.exercises[0].sets[0] = { reps: "1.5", weightKg: "40", completed: true };
  assert.throws(() => buildWorkoutPayload(draft, "2026-12-20T10:10:00.000Z"), /Enter 1–100 reps/);

  const summary = summarizeWorkout({
    id: "session-1",
    title: "Upper",
    startedAt: "2026-12-20T10:00:00.000Z",
    finishedAt: "2026-12-20T10:45:00.000Z",
    exercises: [{
      exercise: { slug: "bench-press", name: "Bench Press" },
      sets: [
        { setNumber: 1, reps: 8, weightKg: 60, completed: true },
        { setNumber: 2, reps: 6, weightKg: 60, completed: true },
        { setNumber: 3, reps: 8, weightKg: null, completed: false },
      ],
    }],
  });
  assert.deepEqual(summary, {
    exercisesCompleted: 1,
    setsCompleted: 2,
    repetitions: 14,
    volumeKg: 840,
    durationSeconds: 2700,
  });
});
