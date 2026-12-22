import { useEffect, useMemo, useState } from "react";
import { request } from "../lib/api";
import { buildPlanPayload, type PlanDayDraft, type PlanExerciseDraft } from "../lib/plan-builder";

type CatalogueExercise = { id: string; name: string; equipment: string | null; muscles: string[] };
type BuilderDay = PlanDayDraft & { id: string; selectedExerciseSlug: string };
const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const addOrder = [1, 2, 3, 4, 5, 6, 0];

function newDay(weekday: number, serial: number): BuilderDay {
  return { id: `plan-day-${Date.now()}-${serial}`, weekday, title: "Training day", exercises: [], selectedExerciseSlug: "" };
}

type InitialPlan = {
  id: string;
  name: string;
  days: Array<{
    weekday: number;
    title: string;
    exercises: Array<{
      targetSets: number;
      repMin: number;
      repMax: number;
      restSeconds: number;
      exercise: { slug: string };
    }>;
  }>;
};

export default function PlanBuilderModal({
  initialPlan = null,
  onClose,
  onCreated,
}: {
  initialPlan?: InitialPlan | null;
  onClose: () => void;
  onCreated: (planId: string) => void;
}) {
  const [name, setName] = useState(initialPlan?.name ?? "");
  const [days, setDays] = useState<BuilderDay[]>(() =>
    initialPlan
      ? [...initialPlan.days]
          .sort((a, b) => a.weekday - b.weekday)
          .map((day, index) => ({
            id: `plan-day-edit-${index}-${day.weekday}`,
            weekday: day.weekday,
            title: day.title,
            selectedExerciseSlug: "",
            exercises: day.exercises.map((item) => ({
              exerciseSlug: item.exercise.slug,
              targetSets: item.targetSets,
              repMin: item.repMin,
              repMax: item.repMax,
              restSeconds: item.restSeconds,
            })),
          }))
      : [],
  );
  const [catalogue, setCatalogue] = useState<CatalogueExercise[]>([]);
  const [search, setSearch] = useState("");
  const [catalogueLoading, setCatalogueLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const loadCatalogue = async () => {
    setCatalogueLoading(true);
    setError("");
    try {
      const result = await request<{ data: CatalogueExercise[] }>("/api/v1/exercises");
      setCatalogue(result.data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load the exercise catalogue.");
    } finally {
      setCatalogueLoading(false);
    }
  };

  useEffect(() => { void loadCatalogue(); }, []);

  const matchingExercises = useMemo(() => {
    const query = search.trim().toLowerCase();
    return catalogue.filter((exercise) => !query || exercise.name.toLowerCase().includes(query) ||
      exercise.equipment?.toLowerCase().includes(query) || exercise.muscles.some((muscle) => muscle.toLowerCase().includes(query)));
  }, [catalogue, search]);

  const addDay = () => {
    const weekday = addOrder.find((value) => !days.some((day) => day.weekday === value));
    if (weekday === undefined) return;
    setDays((current) => [...current, newDay(weekday, current.length)]);
  };

  const updateDay = (id: string, patch: Partial<BuilderDay>) => {
    setDays((current) => current.map((day) => day.id === id ? { ...day, ...patch } : day));
  };

  const updateExercise = (dayId: string, index: number, patch: Partial<PlanExerciseDraft>) => {
    setDays((current) => current.map((day) => day.id !== dayId ? day : {
      ...day,
      exercises: day.exercises.map((exercise, exerciseIndex) => exerciseIndex === index ? { ...exercise, ...patch } : exercise),
    }));
  };

  const addExercise = (day: BuilderDay) => {
    if (!day.selectedExerciseSlug || day.exercises.length >= 30) return;
    const next: PlanExerciseDraft = { exerciseSlug: day.selectedExerciseSlug, targetSets: 3, repMin: 8, repMax: 12, restSeconds: 90 };
    updateDay(day.id, { exercises: [...day.exercises, next], selectedExerciseSlug: "" });
  };

  const save = async () => {
    const prepared = buildPlanPayload(name, days);
    if (!prepared.payload) { setError(prepared.error ?? "Check your plan details."); return; }
    setSaving(true);
    setError("");
    try {
      const result = await request<{ plan: { id: string } }>(
        initialPlan ? `/api/v1/plans/${encodeURIComponent(initialPlan.id)}` : "/api/v1/plans",
        {
          method: initialPlan ? "PUT" : "POST",
          body: JSON.stringify(prepared.payload),
        },
      );
      onCreated(result.plan.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this plan.");
    } finally {
      setSaving(false);
    }
  };

  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
    <section className="log-modal plan-builder-modal" role="dialog" aria-modal="true" aria-labelledby="plan-builder-title">
      <div className="panel-heading">
        <div><p className="eyebrow">YOUR PROGRAMMING</p><h2 id="plan-builder-title">{initialPlan ? "Edit workout plan" : "Build a workout plan"}</h2><p className="muted">Choose the days and movements that fit your routine. Empty days can be rest or recovery days.</p></div>
        <button type="button" className="icon-button" disabled={saving} onClick={onClose} aria-label="Close plan builder">×</button>
      </div>
      <label className="plan-name-field">Plan name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="e.g. Three-day strength" /></label>
      <label className="plan-search-field">Filter exercise catalogue<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by movement, muscle or equipment" /></label>
      {catalogueLoading ? <p className="muted">Loading exercises…</p> : null}
      {!catalogueLoading && !catalogue.length ? <div className="plan-builder-error"><p>{error || "The exercise catalogue is unavailable."}</p><button type="button" className="outline" onClick={() => void loadCatalogue()}>Retry catalogue</button></div> : null}
      <div className="plan-builder-days">
        {days.map((day) => <article className="plan-builder-day" key={day.id}>
          <div className="plan-builder-day-heading">
            <label>Weekday<select value={day.weekday} onChange={(event) => updateDay(day.id, { weekday: Number(event.target.value) })}>
              {weekdays.map((label, weekday) => <option key={weekday} value={weekday} disabled={days.some((other) => other.id !== day.id && other.weekday === weekday)}>{label}</option>)}
            </select></label>
            <label>Day name<input value={day.title} onChange={(event) => updateDay(day.id, { title: event.target.value })} maxLength={80} /></label>
            <button type="button" className="text-button plan-remove-day" disabled={saving} onClick={() => setDays((current) => current.filter((item) => item.id !== day.id))}>Remove day</button>
          </div>
          <div className="plan-exercise-add">
            <label>Add exercise<select disabled={catalogueLoading || !catalogue.length} value={day.selectedExerciseSlug} onChange={(event) => updateDay(day.id, { selectedExerciseSlug: event.target.value })}>
              <option value="">Choose a movement</option>
              {matchingExercises.map((exercise) => <option key={exercise.id} value={exercise.id}>{exercise.name}{exercise.equipment ? ` · ${exercise.equipment}` : ""}</option>)}
            </select></label>
            <button type="button" className="outline" disabled={!day.selectedExerciseSlug || day.exercises.length >= 30} onClick={() => addExercise(day)}>Add</button>
          </div>
          {day.exercises.length ? <div className="plan-builder-exercises">{day.exercises.map((exercise, index) => {
            const details = catalogue.find((item) => item.id === exercise.exerciseSlug);
            return <div className="plan-builder-exercise" key={`${day.id}-${index}`}>
              <strong>{details?.name ?? exercise.exerciseSlug}</strong>
              <label>Sets<input type="number" min="1" max="12" step="1" value={exercise.targetSets} onChange={(event) => updateExercise(day.id, index, { targetSets: Number(event.target.value) })} /></label>
              <label>Reps from<input type="number" min="1" max="50" step="1" value={exercise.repMin} onChange={(event) => updateExercise(day.id, index, { repMin: Number(event.target.value) })} /></label>
              <label>Reps to<input type="number" min="1" max="100" step="1" value={exercise.repMax} onChange={(event) => updateExercise(day.id, index, { repMax: Number(event.target.value) })} /></label>
              <label>Rest sec<input type="number" min="15" max="600" step="15" value={exercise.restSeconds} onChange={(event) => updateExercise(day.id, index, { restSeconds: Number(event.target.value) })} /></label>
              <button type="button" className="text-button" aria-label={`Remove ${details?.name ?? "exercise"}`} onClick={() => updateDay(day.id, { exercises: day.exercises.filter((_, exerciseIndex) => exerciseIndex !== index) })}>Remove</button>
            </div>;
          })}</div> : <p className="muted plan-rest-note">No exercises. This will be a rest or recovery day.</p>}
        </article>)}
      </div>
      <div className="plan-builder-footer">
        <button type="button" className="outline" disabled={days.length >= 7 || saving} onClick={addDay}>Add training or recovery day</button>
        {error ? <p className="error" role="alert">{error}</p> : null}
        <div className="modal-actions"><button type="button" className="outline" disabled={saving} onClick={onClose}>Cancel</button><button type="button" className="primary" disabled={saving || catalogueLoading} onClick={() => void save()}>{saving ? "Saving plan…" : "Save plan"}</button></div>
      </div>
    </section>
  </div>;
}
