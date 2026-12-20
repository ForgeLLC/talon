import { ui } from "./locale";
import { useEffect, useRef, useState } from "react";
import mark from "../assets/mark-white.svg";
interface Props {
  active: boolean;
  paused: boolean;
  mini?: boolean;
  activity?: "listen" | "work" | "speak";
}
export default function Orb({ active, paused, mini = false, activity }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  const signal = useRef<Parameters<typeof import("./scene").createScene>[2]>({
    active,
    paused,
    mini,
    activity,
    skip: false,
  });
  useEffect(() => {
    signal.current.activity = activity;
    signal.current.active = active;
    signal.current.paused = paused;
    signal.current.refresh?.();
  }, [active, paused, activity]);
  useEffect(() => {
    let disposed = false,
      release = () => {};
    const el = host.current!;
    const lost = () => {
      setFallback(true);
      release();
      release = () => {};
    };
    el.addEventListener("webglcontextlost", lost, true);
    void import("./scene")
      .then(({ createScene }) => {
        if (disposed) return;
        release = createScene(
          el,
          false,
          signal.current,
          () => el.classList.add("ready"),
          () => {},
        );
      })
      .catch(() => {
        if (!disposed) setFallback(true);
      });
    return () => {
      el.removeEventListener("webglcontextlost", lost, true);
      disposed = true;
      release();
    };
  }, []);
  return (
    <>
      <div ref={host} className="scene" aria-hidden="true" />
      <div className="anchor">
        {fallback && <img src={mark} alt={ui("Talon")} />}
      </div>
    </>
  );
}
