import React, { memo, useId } from "react";
import digits from "./clockDigits";

// Keep the colon centred and the weather still as the digits change.
const left = [0, 83, 167, 194, 277];
const width = 353;
const height = 100;
export default memo(function GlassTime({ value }) {
  const id = useId();
  const glyphs = [...value].map((d, i) => (
    <path
      key={i + d}
      className="timeGlyph"
      d={digits[d]}
      transform={"translate(" + left[i] + " 0)"}
    />
  ));
  return (
    <strong
      className="glassTime"
      style={{
        "--time-mask": "url(#" + id + "-mask)",
        aspectRatio: width / height,
      }}
    >
      <span>{value}</span>
      <svg
        aria-hidden="true"
        viewBox={`0 0 ${width} ${height}`}
        overflow="visible"
      >
        <defs>
          <clipPath
            id={id + "-mask"}
            clipPathUnits="objectBoundingBox"
            transform={`scale(${1 / width} ${1 / height})`}
          >
            {glyphs}
          </clipPath>
          {/* Light a solid silhouette, then add only its illuminated facets
              to the transmitted colour. A stroke would light every edge. */}
          <filter
            id={id + "-edge"}
            x="-5%"
            width="110%"
            y="-15%"
            height="130%"
            colorInterpolationFilters="sRGB"
          >
            <feOffset in="SourceAlpha" dx=".35" dy="1.25" result="shift" />
            <feGaussianBlur in="shift" stdDeviation=".55" result="lip" />
            <feGaussianBlur in="shift" stdDeviation="3.3" result="curve" />
            {/* The centre transmits the scene. The narrow highlight is
                strongest where the shifted silhouette leaves it exposed. */}
            <feComposite
              in="lip"
              in2="curve"
              operator="arithmetic"
              k2="-.36"
              k3="-.37"
              k4="1.08"
              result="light"
            />
            <feFlood floodColor="#eefaff" />
            <feComposite in2="light" operator="in" />
            <feComposite in2="SourceAlpha" operator="in" result="face" />
            {/* Keep the shadow outside the glyph so pale sky stays luminous. */}
            <feComposite
              in="lip"
              in2="curve"
              operator="arithmetic"
              k2=".15"
              k3=".14"
              result="shade"
            />
            <feComposite
              in="shade"
              in2="SourceAlpha"
              operator="out"
              result="outside"
            />
            <feComposite in="face" in2="outside" operator="over" />
          </filter>
        </defs>
        <g fill="white" filter={"url(#" + id + "-edge)"}>
          {glyphs}
        </g>
      </svg>
    </strong>
  );
});
