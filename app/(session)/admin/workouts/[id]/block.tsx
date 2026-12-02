"use client";

import { memo, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { BarLoad, perSide } from "@/app/ui/bar-load";
import { Icon } from "@/app/ui/icons";
import { Notation } from "@/app/ui/notation";
import { dayLabel } from "@/src/lib/day-format";
import {
  STANDARD_BAR_KG, collapseSets, formatNumber, hasResult, isLogged, limits, setNotation,
  type BlockDoc, type ExerciseInfo, type FieldInfo, type SetActual, type SetDoc, type SetTarget,
} from "@/src/lib/workout-doc";
import {
  placeholderFor, previousFor, restFor, type EditAction, type ExerciseHistory, type HistorySet,
} from "@/src/lib/workout-edit";
import { rpeCodec } from "./field-input";
import { MeasureInput } from "./measure-input";
import { Menu, type MenuItem } from "./menu";
import styles from "./session.module.css";
import type { SheetState } from "./sheets";
import { fieldSpecs } from "./specs";
import { gripHintId, gripId } from "./use-block-drag";

type Mode = "plan" | "log";

const UNDO_GUARD_MS = 600;

type BlockProps = {
  index: number;
  count: number;
  block: BlockDoc;
  exercise: ExerciseInfo | undefined;
  history: ExerciseHistory | undefined;
  mode: Mode;
  nextSetId: string | null;
  fields: FieldInfo[];
  dispatch: (action: EditAction) => void;
  open: (sheet: SheetState) => void;
  onRemoveBlock: (block: BlockDoc) => void;
  /** The order can still be dragged: a template or a plan, until the first set is done. */
  movable: boolean;
  onGrip: (blockId: string, event: PointerEvent<HTMLElement>) => void;
  onGripKey: (blockId: string, index: number, count: number, event: KeyboardEvent<HTMLElement>) => void;
  onLogged: (seconds: number) => void;
  newId: () => string;
};

/** Put focus somewhere sensible once the thing that had it is gone from the page. */
export function focusSoon(id: string) {
  setTimeout(() => document.getElementById(id)?.focus(), 80);
}

export const addSetId = (blockId: string) => `add-set-${blockId}`;

// Memoised: logging or typing in one exercise leaves the others as they are drawn.
export const ExerciseBlock = memo(function ExerciseBlock(props: BlockProps) {
  const { index, count, block, exercise, history, mode, nextSetId, dispatch, open } = props;
  const name = exercise?.name ?? "Unknown exercise";
  const tracking = exercise?.tracking ?? "weight_reps";
  const unilateral = Boolean(exercise?.unilateral) && (tracking === "weight_reps" || tracking === "bodyweight_reps");
  const log = mode === "log";
  const specs = fieldSpecs(tracking, !log, unilateral);
  const headingId = `h-${block.id}`;
  let working = 0;
  let warm = 0;

  const items: MenuItem[] = [
    { label: "Notes", icon: "note", onSelect: () => open({ kind: "notes", blockId: block.id }) },
    { label: "Rest time", icon: "timer", onSelect: () => open({ kind: "rest", blockId: block.id }) },
    { label: "Replace exercise", icon: "swap", onSelect: () => open({ kind: "picker", replace: block.id }) },
    { label: "Add warm-up set", icon: "plus", disabled: block.sets.length >= limits.setsPerBlock, onSelect: () => dispatch({ type: "addSet", blockId: block.id, setId: props.newId(), warmup: true }) },
    "separator",
    { label: "Move up", icon: "up", disabled: index === 0, onSelect: () => dispatch({ type: "moveBlock", blockId: block.id, to: index - 1 }) },
    { label: "Move down", icon: "down", disabled: index === count - 1, onSelect: () => dispatch({ type: "moveBlock", blockId: block.id, to: index + 1 }) },
    "separator",
    { label: "Remove exercise", icon: "trash", danger: true, onSelect: () => props.onRemoveBlock(block) },
  ];

  return (
    <li className={styles.block}>
      <section id={`b-${block.id}`} aria-labelledby={headingId}>
        <header className={styles.exHead}>
          <span className={styles.exNo} aria-hidden="true">{index + 1}</span>
          <h2 id={headingId} className={styles.exName}>{name}</h2>
          {props.movable && count > 1 && (
            <button
              type="button"
              id={gripId(block.id)}
              className={`icon-btn ${styles.grip}`}
              aria-label={`Move ${name}`}
              aria-roledescription="drag handle"
              aria-describedby={gripHintId}
              onPointerDown={(event) => props.onGrip(block.id, event)}
              onKeyDown={(event) => props.onGripKey(block.id, index, count, event)}
              onContextMenu={(event) => event.preventDefault()}
            >
              <Icon name="grip" />
            </button>
          )}
          <Menu label={`${name}, exercise options`} items={items} />
          {(log && history || block.notes) && (
            <div className={styles.exInfo}>
              {log && history && <LastTime history={history} tracking={tracking} unilateral={unilateral} />}
              {block.notes && <p className={styles.exNotes}>{block.notes}</p>}
            </div>
          )}
        </header>

        {block.sets.length > 0 && (
          <table className={styles.sets} data-sides={log && unilateral ? "" : undefined}>
            <caption className="sr">{name}, sets</caption>
            <colgroup>
              <col className={styles.colSet} />
              {log && <col className={styles.colPrev} />}
              {specs.map((spec) => (
                <col key={spec.key} className={log && unilateral && (spec.key === "reps" || spec.key === "repsRight") ? styles.colSide : undefined} />
              ))}
              <col className={log && unilateral ? styles.colRpe : undefined} />
              {log && <col className={styles.colDone} />}
            </colgroup>
            <thead>
              <tr>
                <th scope="col">Set</th>
                {log && <th scope="col">Previous</th>}
                {specs.map((spec) => (
                  <th key={spec.key} scope="col" className={styles.center}>
                    {spec.ariaLabel ? <><span aria-hidden="true">{spec.head}</span><span className="sr">{spec.long}</span></> : spec.head}
                  </th>
                ))}
                <th scope="col" className={styles.center}>RPE{!log && <span className="sr"> target</span>}</th>
                {log && <th scope="col" className={styles.center}>Done</th>}
              </tr>
            </thead>
            <tbody>
              {block.sets.map((set, at) => {
                if (set.warmup) warm += 1;
                else working += 1;
                const label = set.warmup ? `Warm-up ${warm}` : `Set ${working}`;
                return (
                  <SetRow
                    key={set.id}
                    {...props}
                    set={set}
                    at={at}
                    label={label}
                    shortLabel={set.warmup ? "W" : String(working)}
                    state={!log ? "plan" : isLogged(set) ? "logged" : set.id === nextSetId ? "next" : "pending"}
                    exerciseName={name}
                    tracking={tracking}
                    unilateral={unilateral}
                  />
                );
              })}
            </tbody>
          </table>
        )}
        <button
          type="button"
          id={addSetId(block.id)}
          className={`btn btn--quiet btn--wide ${styles.addSet}`}
          aria-label={`Add set to ${name}`}
          disabled={block.sets.length >= limits.setsPerBlock}
          onClick={() => dispatch({ type: "addSet", blockId: block.id, setId: props.newId() })}
        >
          <Icon name="plus" small />Add set
        </button>
      </section>
    </li>
  );
});

function LastTime({ history, tracking, unilateral }: { history: ExerciseHistory; tracking: ExerciseInfo["tracking"]; unilateral: boolean }) {
  const runs = collapseSets(history.sets.filter((set) => !set.warmup), unilateral);
  if (!runs.length) return null;
  const shown = runs.slice(0, 4);
  return (
    <p className={styles.exLast}>
      Last: {dayLabel(history.day)}
      {shown.map((run, at) => (
        <span key={at}>{at === 0 ? ", " : "; "}<Notation measures={{ ...run.measures, rpe: null }} tracking={tracking} count={run.count} unilateral={unilateral} /></span>
      ))}
      {runs.length > shown.length && ", and more"}
    </p>
  );
}

type RowProps = BlockProps & {
  set: SetDoc;
  at: number;
  label: string;
  shortLabel: string;
  state: "plan" | "pending" | "next" | "logged";
  exerciseName: string;
  tracking: ExerciseInfo["tracking"];
  unilateral: boolean;
};

function previousText(previous: HistorySet, tracking: ExerciseInfo["tracking"], unilateral: boolean) {
  return setNotation({ ...previous.measures, rpe: null }, tracking, unilateral);
}

function SetRow({ block, set, at, label, shortLabel, state, exercise, exerciseName, tracking, unilateral, history, fields, dispatch, open, onLogged }: RowProps) {
  const row = useRef<HTMLTableRowElement>(null);
  const [flagged, setFlagged] = useState<string | null>(null);
  const flagTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(flagTimer.current), []);

  const log = state !== "plan";
  const logged = state === "logged";
  const specs = fieldSpecs(tracking, !log, unilateral);
  const placeholder = placeholderFor(block, at, history, unilateral);
  const previous = log ? previousFor(history, block, at) : null;
  const source = log ? set.actual : set.target;
  const hasExtra = fields.some((field) => field.exerciseId === null || field.exerciseId === block.exerciseId);

  const edit = (patch: Partial<SetTarget> & Partial<SetActual>) => {
    setFlagged(null);
    dispatch(log
      ? { type: "editActual", blockId: block.id, setId: set.id, patch }
      : { type: "editTarget", blockId: block.id, setId: set.id, patch });
  };

  const toggleDone = () => {
    if (!log) {
      (document.activeElement as HTMLElement | null)?.blur();
      return;
    }
    if (logged) {
      // A second tap in quick succession is a double tap, not a wish to undo.
      if (set.loggedAt && Date.now() - Date.parse(set.loggedAt) < UNDO_GUARD_MS) return;
      dispatch({ type: "unlogSet", blockId: block.id, setId: set.id });
      return;
    }
    const unreadable = row.current?.querySelector<HTMLInputElement>('input[aria-invalid="true"]');
    if (unreadable) {
      unreadable.focus();
      return;
    }
    const counts = hasResult({
      actual: {
        ...set.actual,
        reps: set.actual.reps ?? placeholder.reps,
        repsRight: set.actual.repsRight ?? placeholder.repsRight,
        duration: set.actual.duration ?? placeholder.duration,
        distance: set.actual.distance ?? placeholder.distance,
      },
      custom: set.custom,
    });
    if (!counts) {
      const inputs = [...(row.current?.querySelectorAll<HTMLInputElement>("input[data-result]") ?? [])];
      const target = inputs.find((input) => !input.value) ?? inputs[0];
      if (target) {
        target.focus();
        setFlagged(target.getAttribute("aria-label"));
        clearTimeout(flagTimer.current);
        flagTimer.current = setTimeout(() => setFlagged(null), 1500);
      }
      return;
    }
    dispatch({ type: "logSet", blockId: block.id, setId: set.id, at: new Date().toISOString(), fallback: placeholder });
    onLogged(restFor(block, exercise));
  };

  const items: MenuItem[] = [
    {
      label: set.warmup ? "Working set" : "Warm-up set",
      icon: "flag",
      onSelect: () => dispatch({ type: "setWarmup", blockId: block.id, setId: set.id, warmup: !set.warmup }),
    },
    ...(log ? [{ label: "Edit target", icon: "pencil" as const, onSelect: () => open({ kind: "target", blockId: block.id, setId: set.id }) }] : []),
    ...(log && hasExtra ? [{ label: "Extra set fields", icon: "note" as const, onSelect: () => open({ kind: "extra", blockId: block.id, setId: set.id }) }] : []),
    "separator" as const,
    {
      label: "Remove set",
      icon: "trash" as const,
      danger: true,
      onSelect: () => {
        if (logged) return open({ kind: "removeSet", blockId: block.id, setId: set.id });
        dispatch({ type: "removeSet", blockId: block.id, setId: set.id });
        // The row and its menu are gone; the exercise's own Add set button is the nearest thing left.
        focusSoon(addSetId(block.id));
      },
    },
  ];

  const barbell = exercise?.equipment === "barbell";
  const callLoad = set.actual.load ?? placeholder.load;

  return (
    <>
      <tr ref={row} className={styles.setRow} data-state={state} aria-current={state === "next" ? "step" : undefined}>
        <th scope="row" className={styles.setCell}>
          <Menu label={`${exerciseName}, ${label} options`} items={items} align="start">
            <span className={styles.setNo}>{shortLabel}</span>
          </Menu>
        </th>
        {log && (
          <td className={styles.prevCell}>
            {previous ? (
              <button
                type="button"
                className={styles.prev}
                disabled={logged}
                aria-label={`${exerciseName}, ${label}: copy previous ${previousText(previous, tracking, unilateral)}`}
                onClick={() => edit({
                  load: previous.measures.load,
                  reps: previous.measures.reps,
                  ...(unilateral ? { repsRight: previous.measures.repsRight ?? previous.measures.reps } : {}),
                  duration: previous.measures.duration,
                  distance: previous.measures.distance,
                })}
              >
                <Notation measures={{ ...previous.measures, rpe: null }} tracking={tracking} warmup={previous.warmup} unilateral={unilateral} />
              </button>
            ) : (
              <span className={styles.noPrev}><span aria-hidden="true">–</span><span className="sr">No previous set</span></span>
            )}
          </td>
        )}
        {specs.map((spec) => {
          const text = `${exerciseName}, ${label} ${spec.ariaLabel ?? (spec.key === "load" ? spec.head : spec.head.toLowerCase())}`;
          const hint = log && !logged
            ? spec.codec.format(spec.read(placeholder))
            : logged && unilateral && spec.key === "repsRight" && set.actual.reps !== null
              ? spec.codec.format(set.actual.reps)
              : "";
          return (
            <td key={spec.key} className={styles.inputCell}>
              <MeasureInput
                codec={spec.codec}
                value={spec.read(source)}
                label={text}
                placeholder={hint || spec.hint || ""}
                inputMode={spec.inputMode}
                result={log && spec.result}
                flagged={flagged === text}
                onValue={(value) => edit(spec.write(value))}
                onEnter={toggleDone}
              />
            </td>
          );
        })}
        <td className={styles.inputCell}>
          <MeasureInput
            codec={rpeCodec}
            value={source.rpe}
            label={`${exerciseName}, ${label} RPE${log ? "" : " target"}`}
            placeholder="RPE"
            className={`${styles.input} ${styles.rpe}`}
            onValue={(value) => edit({ rpe: value })}
            onEnter={toggleDone}
          />
        </td>
        {log && (
          <td className={styles.doneCell}>
            <button
              type="button"
              className={styles.done}
              aria-pressed={logged}
              aria-label={`${exerciseName}, ${label} done`}
              onClick={toggleDone}
            >
              <Icon name="check" />
            </button>
          </td>
        )}
      </tr>
      {state === "next" && barbell && callLoad !== null && (
        <tr className={styles.callout} data-state="next">
          <td colSpan={specs.length + 4}>
            <Callout load={callLoad} barKg={exercise?.barKg ?? null} />
          </td>
        </tr>
      )}
    </>
  );
}

function Callout({ load, barKg }: { load: number; barKg: number | null }) {
  const plates = perSide(load, barKg);
  const bar = barKg ?? STANDARD_BAR_KG;
  if (plates === null) {
    return <p className={styles.noPlates}>No plate combination for {formatNumber(load)} kg.</p>;
  }
  return (
    <div className={styles.calloutBody}>
      <BarLoad load={load} barKg={barKg} size="tool" />
      <div>
        <p className="per-side">Per side</p>
        <p className={styles.plates}>{plates}</p>
        <p className="per-side">Bar {formatNumber(bar)} kg, total {formatNumber(load)} kg</p>
      </div>
    </div>
  );
}
