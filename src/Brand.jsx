import React from "react";
import { siteUrl } from "./paths.mjs";

export const SITE_NAME = "Cave of Origin";
export const SITE_TAGLINE = "VGC RESOURCE";

// Logo image, used in the header, the loading screen and the home page banner.
// To change it, replace public/brand/logo.png. If your file has another name or
// extension (logo.svg, logo.webp…), put it in public/brand/ and update LOGO_FILE.
export const LOGO_FILE = "brand/logo.png";
export const LOGO_URL = siteUrl(LOGO_FILE);

export function LogoMark({ className = "" }) {
  return (
    <span className={`brand-mark ${className}`} aria-hidden="true">
      <img src={LOGO_URL} alt="" width="48" height="48" decoding="async" />
    </span>
  );
}

export function Brand({ onClick }) {
  return (
    <a
      className="brand"
      href={siteUrl("")}
      aria-label={`${SITE_NAME} home`}
      onClick={onClick}
    >
      <LogoMark />
      <span className="brand-text">
        <span>
          Cave <span className="brand-light">of</span> Origin
        </span>
        <small>{SITE_TAGLINE}</small>
      </span>
    </a>
  );
}
