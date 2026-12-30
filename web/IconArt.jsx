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

// Original shortcut illustrations. Every silhouette also works as a
// one-colour stencil. Keep counters open when the user selects white.
const starterArt = {
  github: [
    "#42475b", "#131621",
    <path d="M11 25Q9 16 12 10Q18 10 25 15A31 31 0 0 1 39 15Q46 10 52 10Q55 16 53 25Q57 30 56 37C55 47 46 53 34 54V46H38Q44 46 44 40V38.6a5 5 0 1 0-4 0V40Q40 42 38 42H26Q24 42 24 40V38.6a5 5 0 1 0-4 0V40Q20 46 26 46H30V54C18 53 9 47 8 37Q7 30 11 25Z" />,
  ],
  chatgpt: [
    "#27d8b1", "#00856d",
    Array.from({ length: 6 }, (_, i) => (
      <path key={i} transform={`rotate(${60 * i} 32 32)`}
        d="M34 22H48Q58 23 57 32Q57 40 47 42" fill="none"
        strokeWidth="5.4" />
    )),
  ],
  cloudflare: [
    "#ffa325", "#fa6204",
    <>
      <path d="M35 12C47 5 60 15 56 28Q52 25 47 26Q44 15 35 12Z" fill="var(--mark-detail, #ffb41b)" />
      <path d="M16 50A11 11 0 0 1 15 28A15 15 0 0 1 44 29A11 11 0 0 1 49 50Z
        M12 37H32a1.4 1.4 0 0 1 0 2.8H12a1.4 1.4 0 0 1 0-2.8Z
        M20 43H40a1.4 1.4 0 0 1 0 2.8H20a1.4 1.4 0 0 1 0-2.8Z" />
    </>,
  ],
  feishu: [
    "#43bdff", "#1555eb",
    <>
      <path d="M8 25Q6 24 10 24Q34 23 52 7Q56 4 55 10Q50 30 8 25Z"
        fill="var(--mark-detail, #22d4b2)" />
      <path d="M7 31Q5 29 8 29C28 32 45 29 56 18Q59 15 58 20Q54 41 32 43L21 51L23 41Z" />
      <path d="M21 53Q31 47 40 46Q35 55 23 56Q18 57 21 53" fill="var(--mark-detail, #205ade)" />
    </>,
  ],
  bilibili: [
    "#ff89bb", "#ef3979",
    <>
      <path d="M19 10L25 16M45 10L39 16" strokeWidth="5" fill="none" />
      <path d="M18 16H46Q57 16 57 27V43Q57 54 46 54H18Q7 54 7 43V27Q7 16 18 16Z
        M20 25H44Q49 25 49 30V40Q49 45 44 45H20Q15 45 15 40V30Q15 25 20 25Z" />
      <path d="M24 32V38M40 32V38" strokeWidth="5" fill="none" />
    </>,
  ],
  youtube: [
    "#ff555b", "#e60a26",
    <path d="M6 32C6 15 9 13 32 13S58 15 58 32S55 51 32 51S6 49 6 32Z
      M26 23Q26 21 28 22L43 31Q45 32 43 33L28 42Q26 43 26 41Z" />,
  ],
  zhihu: [
    "#3caaff", "#055cdf",
    <path d="M21 10Q17 20 11 25M19 16H31M10 31H32M24 17C24 36 23 44 11 53M22 37L32 49
      M39 48V17H54V46H46L40 52Z"
      fill="none" strokeWidth="5" />,
  ],
  tencent: [
    "#29c9ff", "#0762e8",
    <>
      <path d="M21 46H17A9 9 0 0 1 16 28A13.5 13.5 0 0 1 42 24L45 28"
        fill="none" stroke="var(--mark-detail, #20bcf8)" strokeWidth="6.5" />
      <path d="M22 30L40 45C50 53 62 41 54 31C50 26 43 26 38 31L21 46"
        fill="none" strokeWidth="6.5" />
    </>,
  ],
  aliyun: [
    "#ffaf32", "#fa6200",
    <>
      <path d="M23 14H14Q6 14 6 22V42Q6 50 14 50H23L27 42H17Q15 42 15 40V24Q15 22 17 22H27Z
        M41 14H50Q58 14 58 22V42Q58 50 50 50H41L37 42H47Q49 42 49 40V24Q49 22 47 22H37Z" />
      <rect x="22" y="28" width="20" height="8" rx="3" />
    </>,
  ],
};

export function StarterArt({ mark }) {
  const id = React.useId();
  const [top, bottom, glyph] = starterArt[mark];
  return (
    <svg className="starterArt" viewBox="0 0 64 64" aria-hidden="true"
      focusable="false">
      <defs><Ramp id={id} colors={[top, bottom]} /></defs>
      <g fill={`url(#${id})`} stroke={`url(#${id})`} strokeWidth="0" fillRule="evenodd" strokeLinecap="round" strokeLinejoin="round">
        {glyph}
      </g>
    </svg>
  );
}
