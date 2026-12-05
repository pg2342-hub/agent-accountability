import { useState } from "react";
import { myName, setMyName } from "./store";

export const SPEEDS = [
  { label: "Fast", ms: 500 },
  { label: "Normal", ms: 1500 },
  { label: "Slow", ms: 3500 },
];

export function Pace({ value, onChange }: { value: number; onChange: (ms: number) => void }) {
  return (
    <div className="seg" role="radiogroup" aria-label="Agent pace">
      {SPEEDS.map((s) => (
        <button key={s.ms} role="radio" aria-checked={value === s.ms} aria-pressed={value === s.ms} onClick={() => onChange(s.ms)}>
          {s.label}
        </button>
      ))}
    </div>
  );
}

export function NameField() {
  const [name, setName] = useState(myName);
  return (
    <label className="namefield">
      <span>Your name in runs</span>
      <input
        value={name}
        maxLength={40}
        onChange={(e) => {
          setName(e.target.value);
          setMyName(e.target.value || "Priya");
        }}
      />
    </label>
  );
}

