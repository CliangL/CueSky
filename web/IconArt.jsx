import React from "react";

// Icons can be present in the grid, a folder and the settings sample at
// once. Callers scope paint servers to one illustration with useId().
export function Ramp({ id, colors, horizontal = false }) {
  return (
    <linearGradient id={id} x2={horizontal ? 1 : 0} y2={horizontal ? 0 : 1}>
      {colors.map((color, i) => (
        <stop key={i} offset={i / (colors.length - 1)} stopColor={color} />
      ))}
    </linearGradient>
  );
}

export function IconArt({ top, bottom, ink, raised, children }) {
  return (
    <svg
      className="shortcutArt"
      viewBox="0 0 64 64"
      aria-hidden="true"
      stroke={ink}
      style={{ "--sky": top, "--base": bottom }}
    >
      <g
        className={raised ? "raisedArt" : undefined}
        fill="white"
        stroke="none"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        {children}
      </g>
    </svg>
  );
}
