import { useCallback, useEffect, useRef, useState } from "react";
import { Game, HudState } from "./game/engine";
import { RHYME } from "./game/audio";
import { Btn, Cracks, Lyrics, MapView, TouchControls } from "./components/Overlays";
import { Hud } from "./components/Hud";

const CONTROLS: [string, string][] = [
  ["W A S D / Arrows", "Drive & steer"],
  ["Shift", "Boost"],
  ["Space", "Brake"],
  ["E (hold)", "Scan / rescue / drill"],
  ["B", "Enter / exit Starship"],
  ["F", "Radar pulse"],
  ["C", "Camera mode"],
  ["Mouse drag / wheel", "Look & zoom"],
  ["L", "Headlights"],
  ["H", "Hibernate & recharge"],
  ["M", "World map"],
  ["R", "Get unstuck"],
  ["P / Esc", "Pause"],
];

export default function App() {
  const host = useRef<HTMLDivElement>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [hud, setHud] = useState<HudState | null>(null);
  const [map, setMap] = useState(false);
  const [error, setError] = useState("");
  const [touch] = useState(() => window.matchMedia("(pointer: coarse)").matches);

  useEffect(() => {
    let g: Game | null = null;
    try {
      g = new Game(host.current!, setHud);
      setGame(g);
    } catch (e) {
      setError(String(e));
    }
    return () => g?.dispose();
  }, []);

  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.code === "KeyM" && !e.repeat) setMap((m) => !m);
      if (e.code === "Escape") setMap(false);
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, []);

  const openMap = useCallback(() => setMap(true), []);
  const phase = hud?.phase ?? "loading";

  return (
    <div className="fixed inset-0 overflow-hidden bg-[#140805] font-sans">
      <div ref={host} className="absolute inset-0" />

      {error && (
        <div className="absolute inset-0 flex items-center justify-center p-8 text-center text-white">
          <div>
            <h1 className="text-2xl font-bold">WebGL is required</h1>
            <p className="mt-2 text-white/60">Please open this game in a modern browser with hardware acceleration enabled.</p>
          </div>
        </div>
      )}

      {!error && phase === "loading" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#140805] text-white">
          <div className="text-3xl font-thin uppercase tracking-[0.5em]">Landing on Mars</div>
          <div className="mt-6 h-1 w-64 overflow-hidden rounded bg-white/10">
            <div className="h-full bg-orange-500" style={{ width: `${(hud?.progress ?? 0) * 100}%` }} />
          </div>
          <div className="mt-3 text-xs uppercase tracking-widest text-white/40">Surveying 16 km² of terrain…</div>
        </div>
      )}

      {hud && game && (
        <>
          <Cracks integrity={phase === "dead" ? 5 : phase === "playing" || phase === "paused" ? hud.integrity : 100} />

          {phase === "menu" && (
            <div className="absolute inset-0 overflow-y-auto bg-gradient-to-r from-black/80 via-black/40 to-transparent">
              <div className="flex min-h-full max-w-xl flex-col justify-center p-6 md:pl-16">
                <div className="text-xs uppercase tracking-[0.5em] text-orange-300">A Mars survival adventure</div>
                <h1 className="mt-2 text-5xl font-black uppercase leading-none tracking-tight text-white md:text-7xl">
                  Red <span className="text-orange-500">Horizon</span>
                </h1>
                <div className="mt-1 text-lg font-light tracking-[0.3em] text-white/70">THE LAST ROVER</div>
                <p className="mt-5 text-sm leading-relaxed text-white/80">
                  You are <b>Spark</b>, a small rover with a big job. A Starship crew is stranded at Ares Base. Cross 16 km² of canyons, craters, dunes and mountains, find a long-lost friend, rescue a missing astronaut, harvest ice and send your humans home.
                </p>
                <div className="mt-6 flex flex-wrap gap-3">
                  <Btn primary onClick={() => game.start()}>Begin mission</Btn>
                  <Btn onClick={() => game.playRhyme()}>♪ Hear the rover's rhyme</Btn>
                </div>
                <div className="mt-7 grid grid-cols-2 gap-x-6 gap-y-1 text-xs text-white/60">
                  {(touch ? [["Joystick", "Drive"], ["Drag screen", "Look"], ["E (hold)", "Interact"], ["💤", "Recharge"]] : CONTROLS).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2 border-b border-white/10 py-1">
                      <span className="font-mono text-orange-200">{k}</span>
                      <span className="text-right">{v}</span>
                    </div>
                  ))}
                </div>
                <div className="mt-3 text-xs text-white/40">🎧 Best with sound on.</div>
              </div>
            </div>
          )}

          {(phase === "playing" || phase === "paused") && (
            <>
              <Hud game={game} hud={hud} touch={touch} onMap={openMap} />
              {touch && phase === "playing" && <TouchControls game={game} />}
            </>
          )}

          {map && phase === "playing" && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/70 p-4" onClick={() => setMap(false)}>
              <div className="mb-2 text-sm uppercase tracking-[0.4em] text-orange-300">Orbital survey · 4 × 4 km</div>
              <div className="aspect-square w-[min(92vw,78vh)] border border-orange-300/40 shadow-2xl">
                <MapView game={game} hud={hud} size={720} span={4000} />
              </div>
              <div className="mt-2 text-xs text-white/60">Click or press M to close · north is up</div>
            </div>
          )}

          {phase === "paused" && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-black/65 text-white">
              <div className="text-3xl uppercase tracking-[0.5em]">Paused</div>
              <div className="grid grid-cols-2 gap-x-8 gap-y-1 text-xs text-white/60">
                {CONTROLS.map(([k, v]) => (
                  <div key={k}>
                    <span className="font-mono text-orange-200">{k}</span> — {v}
                  </div>
                ))}
              </div>
              <Btn primary onClick={() => game.resume()}>Resume</Btn>
            </div>
          )}

          {phase === "interior" && hud.interior && (
            <div className="pointer-events-none absolute inset-0 z-10 select-none">
              <div className="absolute left-4 top-4 rounded-sm border-l-2 border-orange-400 bg-black/75 px-4 py-2.5 text-white">
                <div className="text-[10px] uppercase tracking-[0.35em] text-orange-300">Inside Starship · {hud.interior.role}</div>
                <div className="text-lg font-black uppercase tracking-[0.18em]">{hud.interior.ship}</div>
                <div className="mt-1 font-mono text-[11px] text-white/70">
                  BAT {Math.round((hud.battery / hud.capacity) * 100)}% · INT {Math.round(hud.integrity)}%
                </div>
              </div>

              <div className="pointer-events-auto absolute right-4 top-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => game.exitShip()}
                  className="cursor-pointer rounded-sm border border-emerald-400/70 bg-black/80 px-4 py-2 text-xs font-semibold uppercase tracking-[0.2em] text-emerald-200 transition hover:bg-emerald-500/20"
                >
                  <span className="mr-1.5 rounded bg-emerald-400 px-1.5 py-0.5 font-mono text-[10px] font-bold text-black">B</span>
                  Exit to Mars
                </button>
              </div>

              {hud.interior.station && (
                <button
                  type="button"
                  onClick={() => game.interiorInteract()}
                  className="pointer-events-auto absolute left-1/2 top-[64%] -translate-x-1/2 cursor-pointer whitespace-nowrap rounded-sm border border-white/35 bg-black/80 px-5 py-2 text-sm text-white transition hover:border-orange-300"
                >
                  <span className="mr-2 rounded bg-orange-500 px-2 py-0.5 font-mono text-xs font-bold text-black">E</span>
                  {hud.interior.station}
                </button>
              )}

              {hud.radio && (
                <div key={hud.radio.id} className="fade-up absolute bottom-5 left-1/2 w-[min(92vw,560px)] -translate-x-1/2 rounded-sm border-l-2 border-orange-400 bg-black/80 px-4 py-2.5 text-white">
                  <div className="text-[10px] font-bold uppercase tracking-[0.3em] text-orange-300">📡 {hud.radio.from}</div>
                  <div className="text-sm">{hud.radio.text}</div>
                </div>
              )}

              {!touch && !hud.radio && (
                <div className="absolute bottom-4 left-1/2 -translate-x-1/2 whitespace-nowrap text-xs tracking-[0.18em] text-white/60">
                  WASD / Arrows move · Drag to look · E interact · B / Esc exit
                </div>
              )}

              {touch && <TouchControls game={game} />}

              {hud.interior.fade > 0.01 && (
                <div className="absolute inset-0 bg-black" style={{ opacity: hud.interior.fade }} />
              )}
            </div>
          )}

          {phase === "cutscene" && hud.cutscene && (
            <div className="pointer-events-none absolute inset-0 z-10">
              <div className="absolute inset-x-0 top-0 h-[9vh] bg-black" />
              <div className="absolute inset-x-0 bottom-0 h-[9vh] bg-black" />
              <div className="absolute inset-x-4 top-[13%] text-center text-white drop-shadow-[0_2px_12px_black]">
                <div className="text-[11px] uppercase tracking-[0.5em] text-orange-300">{hud.cutscene.subtitle}</div>
                <div className="mt-1 text-3xl font-black uppercase tracking-[0.2em] md:text-5xl">{hud.cutscene.title}</div>
              </div>
              <div className="absolute inset-x-4 bottom-[12vh] mx-auto max-w-2xl text-center text-white drop-shadow-[0_1px_6px_black]">
                <span className="mr-2 font-mono text-xs uppercase tracking-[0.25em] text-orange-300">{hud.cutscene.speaker}</span>
                <span className="text-sm md:text-base">“{hud.cutscene.line}”</span>
              </div>
              <div className="pointer-events-auto absolute bottom-[2.2vh] right-5 flex items-center gap-3">
                <span className="hidden text-[10px] uppercase tracking-[0.25em] text-white/45 sm:inline">Space / Enter</span>
                <button
                  type="button"
                  onClick={() => game.skipCutscene()}
                  className="cursor-pointer rounded-sm border border-white/35 bg-black/70 px-4 py-1 text-xs font-semibold uppercase tracking-[0.25em] text-white transition hover:border-orange-300 hover:text-orange-200"
                >
                  Skip
                </button>
              </div>
            </div>
          )}

          {phase === "launch" && (
            <div className="pointer-events-none absolute inset-0">
              <div className="absolute inset-x-0 top-0 h-[8vh] bg-black" />
              <div className="absolute inset-x-0 bottom-0 h-[8vh] bg-black" />
              {hud.countdown > 0 ? (
                <div className="absolute inset-x-0 top-[14%] text-center text-white drop-shadow-[0_2px_10px_black]">
                  <div className="text-xs uppercase tracking-[0.5em]">Ares Hope launch</div>
                  <div key={hud.countdown} className="fade-up font-mono text-7xl">T-{hud.countdown}</div>
                </div>
              ) : (
                <div className="absolute inset-x-0 top-[14%] text-center text-2xl uppercase tracking-[0.5em] text-orange-200 drop-shadow-[0_2px_10px_black]">Liftoff</div>
              )}
              {hud.radio && <div className="absolute inset-x-4 bottom-[10vh] text-center text-white drop-shadow-[0_1px_4px_black]">{hud.radio.from}: “{hud.radio.text}”</div>}
            </div>
          )}

          {phase !== "dead" && phase !== "ending" && <Lyrics line={hud.lyric} />}

          {(phase === "dead" || phase === "ending") && (
            <div className="slow-in absolute inset-0 overflow-y-auto bg-black/70 text-center text-white">
              <div className="flex min-h-full flex-col items-center justify-center p-6">
                <div className={`text-xs uppercase tracking-[0.5em] ${phase === "dead" ? "text-red-400" : "text-emerald-300"}`}>
                  {phase === "dead" ? `Signal lost · ${hud.deathReason}` : "Mission complete · the crew is going home"}
                </div>
                <h2 className="mt-3 text-4xl font-black uppercase">{phase === "dead" ? "Last Transmission" : "Goodnight, Spark"}</h2>
                <div className="mt-6 max-w-xl font-serif text-lg italic leading-relaxed md:text-xl">
                  {RHYME.map((l, i) => (
                    <p key={i} className={`transition-all duration-700 ${hud.lyric === i ? "scale-105 text-cyan-200" : hud.lyric >= 0 ? "text-white/35" : "text-white/85"}`}>
                      {l}
                    </p>
                  ))}
                </div>
                <div className="mt-5 text-xs text-white/50">
                  Sol {hud.sol} · {(hud.odo / 1000).toFixed(2)} km driven · {hud.finds}/{hud.totalFinds} discoveries
                </div>
                <div className="mt-6 flex flex-wrap justify-center gap-3">
                  {phase === "dead" ? (
                    <Btn primary onClick={() => game.respawn()}>Reboot rover</Btn>
                  ) : (
                    <Btn primary onClick={() => game.continueExploring()}>Keep exploring</Btn>
                  )}
                  <Btn onClick={() => game.playRhyme()}>♪ Sing again</Btn>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
