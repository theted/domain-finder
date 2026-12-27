import { useId, useState, type FormEvent } from "react";
import {
  DEFAULT_TLDS,
  DESCRIPTION_MAX,
  DESCRIPTION_MIN,
  FEELS,
  MAX_FEELS,
  MAX_OWN_NAMES,
  MAX_TLDS,
  TLDS,
  toLabel,
  type Feel,
  type Tld,
} from "../../shared/domain.ts";
import { EXAMPLES } from "../examples.ts";
import type { Query } from "../useNameSearch.ts";
import { Spinner } from "./Spinner.tsx";

type Props = {
  busy: boolean;
  checkingOwn: boolean;
  error: string | null;
  step: "brief" | "check";
  onSearch: (query: Query) => void;
  onStop: () => void;
  onCheckOwn: (names: string[], tlds: Tld[]) => void;
};

const STEPS = ["Describe", "Shape", "Check domains"];

const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

export const SearchForm = ({ busy, checkingOwn, error, step, onSearch, onStop, onCheckOwn }: Props) => {
  const id = useId();
  const [description, setDescription] = useState("");
  const [feels, setFeels] = useState<Feel[]>([]);
  const [tlds, setTlds] = useState<Tld[]>(DEFAULT_TLDS);
  const [example, setExample] = useState(() => Math.floor(Math.random() * EXAMPLES.length));
  const [ownNames, setOwnNames] = useState("");
  const [hint, setHint] = useState<string | null>(null);
  const [ownHint, setOwnHint] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (description.trim().length < DESCRIPTION_MIN) {
      setHint("Describe what you're naming in a few words first.");
      return;
    }
    setHint(null);
    onSearch({ description: description.trim(), feels, tlds });
  };

  const checkOwn = (event: FormEvent) => {
    event.preventDefault();
    const names = ownNames
      .split(/[\s,]+/)
      .filter(Boolean)
      .slice(0, MAX_OWN_NAMES);
    if (!names.length) return;
    // Say which ones can't be checked, and leave them in the box, instead of dropping them.
    const unusable = names.filter((name) => toLabel(name) === null);
    setOwnHint(
      unusable.length
        ? `Can't check ${unusable.join(", ")}. Use one name each, in letters a–z (or å, ä, ö, é…), digits and inner hyphens.`
        : null,
    );
    if (unusable.length < names.length) onCheckOwn(names.filter((name) => toLabel(name) !== null), tlds);
    setOwnNames(unusable.join(" "));
  };

  const fillExample = () => {
    setDescription(EXAMPLES[example]!);
    setExample((example + 1) % EXAMPLES.length);
    setHint(null);
  };

  const message = hint ?? error;

  // Where you are in the brief: describing, then choosing, then watching the checks.
  const current = step === "check" ? 2 : description.trim().length < DESCRIPTION_MIN ? 0 : 1;

  return (
    <div className="search">
      <form className="search-form" onSubmit={submit} noValidate>
        <div className="pipeline">
          <span className="pipeline-label">Your naming brief</span>
          <ol aria-label="Name search steps">
            {STEPS.map((label, i) => (
              <li
                key={label}
                className={i === current ? "is-current" : i < current ? "is-done" : undefined}
                aria-current={i === current ? "step" : undefined}
              >
                <span aria-hidden="true">{i < current ? "✓" : i + 1}</span> {label}
              </li>
            ))}
          </ol>
        </div>
        <div className="field">
          <div className="field-head">
            <label htmlFor={`${id}-description`}>What are you naming?</label>
            <button type="button" className="text-button" onClick={fillExample}>
              Try an example
            </button>
          </div>
          <textarea
            id={`${id}-description`}
            className="omnibox"
            rows={2}
            maxLength={DESCRIPTION_MAX}
            placeholder={EXAMPLES[0]}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
        </div>

        <fieldset className="field">
          <legend>
            Feel <span className="hint">up to {MAX_FEELS}, optional</span>
          </legend>
          <div className="chips">
            {FEELS.map((feel) => {
              const on = feels.includes(feel);
              return (
                <button
                  key={feel}
                  type="button"
                  className="chip"
                  aria-pressed={on}
                  disabled={!on && feels.length >= MAX_FEELS}
                  onClick={() => setFeels(toggle(feels, feel))}
                >
                  {feel}
                </button>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="field">
          <legend>
            Domain endings <span className="hint">up to {MAX_TLDS}</span>
          </legend>
          <div className="chips">
            {TLDS.map((tld) => {
              const on = tlds.includes(tld);
              return (
                <button
                  key={tld}
                  type="button"
                  className="chip chip-tld"
                  aria-pressed={on}
                  disabled={on ? tlds.length === 1 : tlds.length >= MAX_TLDS}
                  onClick={() => setTlds(TLDS.filter((t) => (t === tld ? !on : tlds.includes(t))))}
                >
                  .{tld}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="actions">
          <div className="action-main">
            <button type="submit" className="primary" disabled={busy}>
              {busy ? (
                <>
                  <Spinner />
                  Finding names…
                </>
              ) : (
                "Find names"
              )}
            </button>
            {!busy && <p className="action-note">Usually ready in a few seconds</p>}
          </div>
          {busy && (
            <button type="button" className="secondary stop-button" onClick={onStop}>
              Stop search
            </button>
          )}
        </div>
        {message && (
          <p className="form-message" role="alert">
            {message}
          </p>
        )}
      </form>

      <form className="own-form" onSubmit={checkOwn}>
        <label htmlFor={`${id}-own`}>Already have a name in mind?</label>
        <div className="own-row">
          <input
            id={`${id}-own`}
            className="own-input"
            placeholder="yourname"
            autoComplete="off"
            spellCheck={false}
            value={ownNames}
            onChange={(e) => setOwnNames(e.target.value)}
          />
          <button type="submit" className="secondary" disabled={checkingOwn || !ownNames.trim()}>
            {checkingOwn ? (
              <>
                <Spinner />
                Checking…
              </>
            ) : (
              "Check it"
            )}
          </button>
        </div>
        {ownHint && (
          <p className="form-message own-message" role="alert">
            {ownHint}
          </p>
        )}
      </form>
    </div>
  );
};
