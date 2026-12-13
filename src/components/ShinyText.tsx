"use client";

import type { CSSProperties, ReactNode } from "react";

type Easing = "smooth" | "linear" | "snappy";
type Trigger = "loop" | "hover" | "view";

export interface ShinyTextProps {
  text?: string;
  children?: ReactNode;
  color?: string;
  shineColor?: string;
  speed?: number;
  delay?: number;
  angle?: number;
  shineWidth?: number;
  softness?: number;
  bands?: number;
  glow?: number;
  direction?: "left" | "right";
  easing?: Easing;
  trigger?: Trigger;
  yoyo?: boolean;
  followPointer?: boolean;
  pauseOnHover?: boolean;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
}

const EASING_CSS: Record<Easing, string> = {
  linear: "linear",
  smooth: "cubic-bezier(0.45, 0, 0.55, 1)",
  snappy: "cubic-bezier(0.22, 1, 0.36, 1)",
};

const ShinyText = ({
  text,
  children,
  color = "#b5b5b5",
  shineColor = "#ffffff",
  speed = 2,
  delay = 0,
  angle = 120,
  shineWidth = 40,
  direction = "left",
  easing = "smooth",
  trigger = "loop",
  yoyo = false,
  pauseOnHover = false,
  disabled = false,
  className = "",
  style,
}: ShinyTextProps) => {
  const content = text ?? children;
  const durationSec = Math.max(0.4, speed + Math.max(0, delay));
  // With 300% width and 0%..100% sweep, keeping shine inside 36%..64% ensures 100% solid base coverage at rest edges.
  const halfBand = Math.max(4, Math.min(14, shineWidth * 0.35));
  const c1 = 50 - halfBand;
  const c2 = 50;
  const c3 = 50 + halfBand;
  const gradient = disabled
    ? `linear-gradient(${color}, ${color})`
    : `linear-gradient(${angle}deg, ${color} 0%, ${color} ${c1}%, ${shineColor} ${c2}%, ${color} ${c3}%, ${color} 100%)`;

  const shouldAnimateLoop = !disabled && trigger === "loop";

  return (
    <span
      className={`relative inline-block bg-clip-text [-webkit-background-clip:text] [-webkit-text-fill-color:transparent]${
        pauseOnHover ? " hover:[animation-play-state:paused]" : ""
      }${className ? ` ${className}` : ""}`}
      style={{
        color,
        backgroundImage: gradient,
        backgroundSize: disabled ? "100% 100%" : "300% 100%",
        backgroundPosition: "100% 0",
        animation: shouldAnimateLoop
          ? `meowShinySweep ${durationSec}s ${EASING_CSS[easing] ?? "ease-in-out"} infinite ${
              yoyo ? "alternate" : direction === "right" ? "reverse" : "normal"
            }`
          : undefined,
        ...style,
      }}
    >
      {content}
    </span>
  );
};

export default ShinyText;
