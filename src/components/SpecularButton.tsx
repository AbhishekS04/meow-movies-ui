"use client";

import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from "react";

const SIZES: Record<SpecularButtonSize, string> = {
  sm: "px-5 py-2.5 text-[0.875rem]",
  md: "px-7 py-3.5 text-[1rem]",
  lg: "px-[38px] py-[18px] text-[1.125rem]",
};

const BUTTON =
  "group/sb relative isolate m-0 inline-flex cursor-pointer items-center justify-center gap-[0.5em] border-0 [font-family:inherit] font-medium leading-none tracking-[0.01em] [color:var(--sb-text-color)] [border-radius:var(--sb-radius)] [background:color-mix(in_srgb,var(--sb-tint)_calc(var(--sb-tint-opacity)*100%),transparent)] shadow-[0_10px_24px_-14px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.5)] [-webkit-backdrop-filter:blur(var(--sb-blur))] [backdrop-filter:blur(var(--sb-blur))] outline-none [-webkit-tap-highlight-color:transparent] transition-transform duration-250 ease-[cubic-bezier(0.2,0.8,0.2,1)] hover:scale-[1.02] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[3px] focus-visible:[outline-color:color-mix(in_srgb,var(--sb-text-color)_55%,transparent)] disabled:cursor-default disabled:opacity-50 disabled:active:scale-100";

export type SpecularButtonSize = "sm" | "md" | "lg";

export interface SpecularButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "children" | "type"
> {
  children?: ReactNode;
  size?: SpecularButtonSize;
  radius?: number;
  tint?: string;
  tintOpacity?: number;
  blur?: number;
  textColor?: string;
  lineColor?: string;
  baseColor?: string;
  intensity?: number;
  idleIntensity?: number;
  shineSize?: number;
  shineFade?: number;
  thickness?: number;
  glow?: number;
  speed?: number;
  followMouse?: boolean;
  proximity?: number;
  autoAnimate?: boolean;
  type?: "button" | "submit" | "reset";
}

const SpecularButton = ({
  children,
  size = "lg",
  radius = 28,
  tint = "#ffffff",
  tintOpacity = 0.08,
  blur = 14,
  textColor = "#ffffff",
  lineColor = "rgba(255,255,255,0.65)",
  baseColor = "rgba(255,255,255,0.18)",
  disabled = false,
  type = "button",
  onClick,
  className = "",
  style,
  // Accept extra props silently so call sites remain drop-in compatible
  intensity: _intensity,
  idleIntensity: _idleIntensity,
  shineSize: _shineSize,
  shineFade: _shineFade,
  thickness: _thickness,
  glow: _glow,
  speed: _speed,
  followMouse: _followMouse,
  proximity: _proximity,
  autoAnimate: _autoAnimate,
  ...rest
}: SpecularButtonProps) => {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={`${BUTTON} ${SIZES[size] ?? SIZES.lg}${className ? ` ${className}` : ""}`}
      style={
        {
          "--sb-radius": `${radius}px`,
          "--sb-tint": tint,
          "--sb-tint-opacity": tintOpacity,
          "--sb-blur": `${blur}px`,
          "--sb-text-color": textColor,
          boxShadow: `0 10px 24px -14px rgba(0,0,0,0.45), inset 0 0 0 1px ${baseColor}, inset 0 1px 0 ${lineColor}`,
          ...style,
        } as CSSProperties
      }
      {...rest}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 [border-radius:inherit] opacity-0 transition-opacity duration-300 group-hover/sb:opacity-100"
        style={{
          background:
            "linear-gradient(125deg, rgba(255,255,255,0.28) 0%, transparent 45%, rgba(255,255,255,0.14) 100%)",
        }}
      />
      <span className="relative z-[2] inline-flex items-center gap-[inherit]">{children}</span>
    </button>
  );
};

export default SpecularButton;
