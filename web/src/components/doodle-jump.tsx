"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, Pause, X } from "lucide-react";
import {
  createJump, JUMP_HEIGHT, JUMP_HZ, JUMP_MONTHLY_LIMIT, JUMP_PLAYER_RADIUS, JUMP_WIDTH, jumpScore, stepJump,
  type Jump,
} from "../../../worker/src/jump-engine";
import { fetchJumpStatus, finishJumpRun, startJumpRun, restartJumpRound, savedMember, type JumpStatus } from "@/lib/api";
import { AVATARS } from "@/lib/assets";
import { Button } from "@/components/ui/button";
import { SFX } from "@/lib/sounds";

const TICK = 1000 / JUMP_HZ;
const number = new Intl.NumberFormat("ru-RU");
type Run = { game: Jump; id: string; input: string[]; tilt: boolean };
type Phase = "opening" | "playing" | "saving" | "result" | "error";

function askForTilt() {
  const orientation = window.DeviceOrientationEvent as
    | (typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> })
    | undefined;
  if (!orientation || !window.matchMedia("(pointer: coarse)").matches) return Promise.resolve(false);
  return orientation.requestPermission
    ? orientation.requestPermission().then((value) => value === "granted", () => false)
    : Promise.resolve(true);
}

function draw(ctx: CanvasRenderingContext2D, game: Jump, scale: number, avatar?: HTMLImageElement) {
  const platformHeight = Math.max(3.5, 6 - game.camera / 1800) * scale;
  const avatarRadius = JUMP_PLAYER_RADIUS * scale;
  ctx.fillStyle = "#151613";
  ctx.fillRect(0, 0, JUMP_WIDTH, JUMP_HEIGHT);
  for (const p of game.platforms) {
    const y = JUMP_HEIGHT - p.y + game.camera;
    if (p.broken) continue;
    ctx.fillStyle = p.kind === "cracked" ? "#bc8171" : p.motion ? "#9bd4f4" : "#d8e78e";
    ctx.beginPath();
    ctx.roundRect(p.x, y, p.width, platformHeight, 3 * scale);
    ctx.fill();
    if (p.kind === "cracked") {
      ctx.strokeStyle = "#593e39";
      ctx.beginPath();
      ctx.moveTo(p.x + p.width / 2, y);
      ctx.lineTo(p.x + p.width / 2 - 4, y + platformHeight / 2);
      ctx.lineTo(p.x + p.width / 2 + 2, y + platformHeight);
      ctx.stroke();
    }
    if (p.kind === "boots" || p.kind === "helicopter") {
      ctx.font = `${20 * scale}px system-ui`;
      ctx.textAlign = "center";
      ctx.fillText(p.kind === "boots" ? "🥾" : "🚁", p.x + p.width / 2, y - 4);
    }
  }
  // Keep the avatar's bottom at the collision point, even when it is drawn larger.
  const y = JUMP_HEIGHT - game.y + game.camera + JUMP_PLAYER_RADIUS - avatarRadius;
  ctx.save();
  ctx.beginPath();
  ctx.arc(game.x, y, avatarRadius, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = "#d8e78e";
  ctx.fillRect(game.x - avatarRadius, y - avatarRadius, avatarRadius * 2, avatarRadius * 2);
  if (avatar?.complete && avatar.naturalWidth) {
    ctx.drawImage(avatar, game.x - avatarRadius, y - avatarRadius, avatarRadius * 2, avatarRadius * 2);
  }
  ctx.restore();
}

function JumpField({
  run, paused, onPause, onDone,
}: {
  run: Run;
  paused: boolean;
  onPause: () => void;
  onDone: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const touch = useRef<number | null>(null);
  const [score, setScore] = useState(() => jumpScore(run.game));
  const [usingTilt, setUsingTilt] = useState(false);
  const callbacks = useRef({ onPause, onDone });
  callbacks.current = { onPause, onDone };

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const src = AVATARS[savedMember()?.name ?? ""];
    const avatar = src ? new Image() : undefined;
    if (avatar && src) avatar.src = src;
    const mobile = window.matchMedia("(width < 40rem)");
    const render = () => draw(ctx, run.game, mobile.matches ? 2 : 1, avatar);
    render();
    if (paused) return;

    let tilt = 0;
    let tiltSeen = false;
    const keys = new Set<string>();
    const orientation = (event: DeviceOrientationEvent) => {
      if (event.gamma == null) return;
      tilt = Math.round(Math.max(-5, Math.min(5, event.gamma / 2.7)));
      if (!tiltSeen) {
        tiltSeen = true;
        setUsingTilt(true);
      }
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      if (event.type === "keydown") keys.add(event.key);
      else keys.delete(event.key);
    };
    const visibility = () => {
      if (document.hidden) callbacks.current.onPause();
    };
    if (run.tilt) window.addEventListener("deviceorientation", orientation);
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    document.addEventListener("visibilitychange", visibility);

    let previous = performance.now();
    let bank = 0;
    let frame = 0;
    let reported = jumpScore(run.game);
    const tick = (now: number) => {
      bank += Math.min(100, now - previous);
      previous = now;
      const arrows = (keys.has("ArrowRight") ? 5 : 0) - (keys.has("ArrowLeft") ? 5 : 0);
      const input = touch.current ?? (keys.size ? arrows : tilt);
      while (bank >= TICK && !run.game.done) {
        bank -= TICK;
        run.input.push(String.fromCharCode(53 + input));
        stepJump(run.game, input);
      }
      render();
      const next = jumpScore(run.game);
      if (next !== reported && (run.game.done || run.game.ticks % 4 === 0)) {
        reported = next;
        setScore(next);
      }
      if (run.game.done) callbacks.current.onDone();
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("deviceorientation", orientation);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      document.removeEventListener("visibilitychange", visibility);
      touch.current = null;
    };
  }, [run, paused]);

  return (
    <div className="relative mx-auto grid min-h-0 w-full flex-1 place-items-center overflow-hidden rounded-2xl bg-[#151613] sm:max-w-[288px]">
      <canvas
        ref={canvas}
        width={JUMP_WIDTH}
        height={JUMP_HEIGHT}
        aria-label="Игровое поле Doodle Jump"
        className="h-full max-h-full w-full touch-none object-contain"
        onPointerDown={(event) => {
          if (paused) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          touch.current = event.clientX < bounds.left + bounds.width / 2 ? -5 : 5;
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerUp={() => { touch.current = null; }}
        onPointerCancel={() => { touch.current = null; }}
      />
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-3 text-white">
        <div className="rounded-lg bg-black/70 px-3 py-1 text-2xl font-semibold tabular-nums sm:px-2.5 sm:text-base">{number.format(score)}</div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="pointer-events-auto size-14 bg-black/70 text-white sm:size-11"
          aria-label="Пауза"
          onClick={onPause}
        >
          <Pause className="size-6 sm:size-4" />
        </Button>
      </div>
      {run.game.ticks < 120 && !paused && (
        <p className="pointer-events-none absolute inset-x-2 bottom-3 text-center text-base text-white/80 sm:text-xs">
          {usingTilt ? "Наклоняй телефон" : "Наклон, касания слева и справа или стрелки"}
        </p>
      )}
    </div>
  );
}

function playerSummary(player: JumpStatus["players"][number], isMe = false) {
  if (player.used === 0) {
    if (isMe) return "Пока без попыток";
    return player.name === "Аня" ? "Пока не играла" : "Пока не играл";
  }
  return `${number.format(player.best)} · ${player.used} из ${JUMP_MONTHLY_LIMIT}`;
}

function monthLabel(month: string) {
  return new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${month}-01T00:00:00Z`));
}

export function DoodleJump({ onPrize }: { onPrize: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opening = useRef(false);
  const requestId = useRef<string | null>(null);
  const [status, setStatus] = useState<JumpStatus | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [phase, setPhase] = useState<Phase>("opening");
  const [paused, setPaused] = useState(false);
  const [result, setResult] = useState<number | null>(null);
  const [error, setError] = useState("");
  const sentPrize = useRef<string | undefined>(undefined);

  useEffect(() => {
    let active = true;
    void fetchJumpStatus().then((data) => {
      if (active && !opening.current) setStatus((current) => current ?? data);
    }, () => undefined);
    return () => { active = false; };
  }, []);

  const memberId = savedMember()?.id;
  const me = status?.players.find((player) => player.id === memberId);
  const other = status?.players.find((player) => player.id !== memberId);

  function report(data: JumpStatus) {
    setStatus(data);
    if (data.prize?.id && sentPrize.current !== data.prize.id) {
      sentPrize.current = data.prize.id;
      onPrize();
    }
  }

  async function start() {
    if (opening.current) return;
    opening.current = true;
    if (!dialog.current?.open) dialog.current?.showModal();
    setPhase("opening");
    setError("");
    setResult(null);
    setPaused(false);
    try {
      const permission = status?.remaining === 0 ? Promise.resolve(false) : askForTilt();
      if (status?.remaining === 0) {
        const current = await fetchJumpStatus();
        report(current);
        if (current.remaining === 0) {
          setPhase("result");
          setRun(null);
          return;
        }
      }
      const tilt = await permission;
      requestId.current ??= crypto.randomUUID();
      const data = await startJumpRun(requestId.current);
      requestId.current = null;
      report(data);
      setRun({ id: data.runId, game: createJump(data.seed), input: [], tilt });
      setPhase("playing");
    } catch (err) {
      try {
        const current = await fetchJumpStatus();
        report(current);
        if (current.remaining === 0) {
          requestId.current = null;
          setRun(null);
          setPhase("result");
          return;
        }
      } catch {
        // Keep the original error and reuse the request ID on retry.
      }
      setError(err instanceof Error ? err.message : "Не удалось начать игру");
      setPhase("error");
    } finally {
      opening.current = false;
    }
  }

  async function finish(active: Run) {
    setPhase("saving");
    setError("");
    try {
      const data = await finishJumpRun(active.id, active.input.join(""));
      report(data);
      setResult(data.score);
      setPhase("result");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить результат");
      setPhase("error");
    }
  }

  async function startNextRound() {
    if (!status?.canRestart || opening.current) return;
    opening.current = true;
    setPhase("saving");
    setError("");
    try {
      report(await restartJumpRound(status.month, status.round));
      requestId.current = null;
      setRun(null);
      setResult(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось завершить кон");
      try {
        report(await fetchJumpStatus());
      } catch {
        // Preserve the last known scoreboard until the next request.
      }
    } finally {
      opening.current = false;
      setPhase("result");
    }
  }

  function close() {
    if (phase === "opening" || phase === "saving") return;
    if (phase === "playing") {
      setPaused(true);
      return;
    }
    setRun(null);
    dialog.current?.close();
  }

  return (
    <>
      <button
        type="button"
        className="group grid min-h-10 min-w-0 cursor-pointer content-start text-left max-md:gap-1"
        data-cuelume-press={SFX.nav}
        onClick={() => void start()}
      >
        <span className="text-muted-foreground group-hover:text-foreground group-focus-visible:text-foreground group-hover:underline group-focus-visible:underline inline-flex items-center gap-1 underline-offset-2">
          Doodle Jump <ArrowRight aria-hidden="true" className="size-[1em] shrink-0" />
        </span>
        {me && other ? (
          <span className="grid font-medium tabular-nums max-md:gap-0.5">
            <span>Я · {playerSummary(me, true)}</span>
            <span>{other.name} · {playerSummary(other)}</span>
          </span>
        ) : (
          <span className="font-medium">{JUMP_MONTHLY_LIMIT} попыток · 500 ₽</span>
        )}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="jump-title"
        className="bg-background text-foreground fixed inset-0 m-auto h-dvh w-full max-h-none max-w-none p-0 backdrop:bg-black/60 sm:h-[min(760px,95dvh)] sm:max-w-[440px] sm:rounded-2xl"
        onCancel={(event) => { event.preventDefault(); close(); }}
      >
        <div className="mx-auto flex h-full w-full max-w-[440px] flex-col gap-3 overflow-y-auto px-4 pt-[max(12px,env(safe-area-inset-top))] pb-[max(16px,env(safe-area-inset-bottom))]">
          <header className="flex items-center justify-between gap-2">
            <h2 id="jump-title" className="text-lg font-semibold">Doodle Jump</h2>
            <Button type="button" variant="ghost" size="icon" aria-label="Закрыть игру" disabled={phase === "opening" || phase === "saving"} onClick={close}>
              <X />
            </Button>
          </header>
          {phase === "playing" && run && (
            <>
              <JumpField
                key={run.id}
                run={run}
                paused={paused}
                onPause={() => setPaused(true)}
                onDone={() => void finish(run)}
              />
              {paused && (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" onClick={() => setPaused(false)}>Продолжить</Button>
                  <Button type="button" variant="ghost" onClick={() => {
                    setRun(null);
                    dialog.current?.close();
                  }}>Выйти из попытки</Button>
                </div>
              )}
            </>
          )}
          {(phase === "opening" || phase === "saving") && (
            <p role="status" className="text-muted-foreground py-12 text-center text-sm">
              {phase === "opening" ? "Запускаем игру…" : "Сохраняем результат…"}
            </p>
          )}
          {phase === "error" && (
            <div className="space-y-3">
              <p role="alert" className="text-destructive text-sm">{error}</p>
              <Button type="button" onClick={() => run?.game.done ? void finish(run) : void start()}>Повторить</Button>
            </div>
          )}
          {phase === "result" && status && (
            <div className="grid gap-5">
              {result !== null && (
                <div>
                  <p className="text-muted-foreground text-sm">Результат</p>
                  <p className="text-4xl font-semibold tabular-nums">{number.format(result)}</p>
                </div>
              )}
              <div>
                <p className="text-muted-foreground mb-2 text-sm capitalize">{monthLabel(status.month)}</p>
                {[...status.players].sort((a, b) => b.best - a.best).map((player) => (
                  <div key={player.id} className="border-border flex items-center justify-between gap-2 border-b py-2">
                    <span>{player.name}</span>
                    {player.used === 0 ? (
                      <span className="text-muted-foreground text-sm">{playerSummary(player)}</span>
                    ) : (
                      <strong className="tabular-nums">{playerSummary(player)}</strong>
                    )}
                  </div>
                ))}
              </div>
              {status.prize?.winner && status.prize.month && (
                <p className="text-muted-foreground text-sm">{monthLabel(status.prize.month)} · получатель 500 ₽ — {status.prize.winner}. Перевод на Рокете.</p>
              )}
              <p className="text-muted-foreground text-sm">Приз за кон — 500 ₽ за лучший результат.</p>
              {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
              {status.canRestart && (
                <Button type="button" onClick={() => void startNextRound()}>Перевести 500 ₽ и начать новый кон</Button>
              )}
              {status.remaining > 0 ? (
                <Button type="button" onClick={() => void start()}>Играть · осталось {status.remaining}</Button>
              ) : (
                <p className="text-muted-foreground text-sm">Попытки закончились. Следующие попытки будут в новом коне.</p>
              )}
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}
