// Who's in the run, in the spirit of a huddle card without the call: faces, roles, who's here,
// who has control, and one clear way in. In the demo you can step into anyone's seat; with the
// session server, you invite people with the link.
import { useEffect, useRef, useState } from "react";
import { ROLE_HELP, type Meta, type Role } from "../../shared/types";
import { runtime } from "../runtime";
import { Avatar, AvatarGroup } from "../ui/avatar";

export function Room({
  meta,
  me,
  onSwitch,
  openSignal = 0,
}: {
  meta: Meta;
  me: string;
  onSwitch: (p: { name: string; role: Role }) => void;
  openSignal?: number; // bump to open the card (the tour does)
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (openSignal) setOpen(true);
  }, [openSignal]);
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const here = meta.participants.filter((p) => p.online).length;

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("mousedown", close);
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("mousedown", close);
      removeEventListener("keydown", esc);
    };
  }, [open]);

  // You first, then whoever has control, then everyone else.
  const people = [...meta.participants].sort((a, b) => Number(b.name === me) - Number(a.name === me) || Number(b.name === meta.owner) - Number(a.name === meta.owner));

  return (
    <div className="room" ref={ref} data-tour="presence">
      <button className="room__btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog" title="Who's in this run">
        <AvatarGroup max={5} size={24}>
          {meta.participants.map((p) => (
            <Avatar key={p.name} name={p.name} size={24} shape="square" status={p.online ? "online" : undefined} />
          ))}
        </AvatarGroup>
        <span className="small">
          {here} here<span className="faint"> · you're {me}</span>
        </span>
        <svg viewBox="0 0 16 16" aria-hidden="true" className="ico chev">
          <path d="M4 6l4 4 4-4" />
        </svg>
      </button>

      {open && (
        <div className="room__card" role="dialog" aria-label="People in this run" data-tour="room">
          <div className="room__labels">
            <p className="room__label">In this run</p>
            {runtime.mode === "local" && <span className="tag demo">Demo seats</span>}
          </div>
          <ul className="room__list">
            {people.map((p) => (
              <li key={p.name} className={p.name === me ? "me" : ""}>
                <Avatar name={p.name} size={32} shape="square" status={p.online ? "online" : undefined} />
                <div className="room__who">
                  <span className="room__name">
                    {p.name}
                    {p.name === me && <span className="faint"> (you)</span>}
                    {p.name === meta.owner && <span className="tag ctl">has control</span>}
                  </span>
                  <span className="faint small" title={ROLE_HELP[p.role]}>
                    {p.role[0].toUpperCase() + p.role.slice(1)} · {p.online ? "here" : "offline"}
                    {p.simulated ? " · simulated" : ""}
                  </span>
                </div>
                {runtime.mode === "local" && p.name !== me && (
                  <button
                    className="btn small"
                    onClick={() => {
                      onSwitch({ name: p.name, role: p.role });
                      setOpen(false);
                    }}
                  >
                    Be {p.name}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {runtime.mode === "local" ? (
            <p className="room__foot faint small">
              Demo only. This run lives in your browser with simulated teammates, so you can take any seat to see it from their side. In a shared run,
              everyone joins from an invite link as themselves and can only act as themselves.
            </p>
          ) : (
            <div className="room__foot">
              <button
                className="btn primary"
                onClick={() =>
                  navigator.clipboard?.writeText(location.href).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  })
                }
              >
                {copied ? "Link copied" : "Copy invite link"}
              </button>
              <span className="faint small">People who open it choose a name and a role.</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
