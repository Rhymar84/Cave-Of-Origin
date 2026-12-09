import React from "react";
import { createRoot } from "react-dom/client";
import { ArrowRight, CalendarDays, Home as HomeIcon, Medal, Search, Shield, TrendingUp, Trophy, Users } from "lucide-react";
import { Brand, LOGO_URL, SITE_NAME } from "./Brand.jsx";
import { ThemeSelector } from "./ThemeSelector.jsx";
import { siteUrl } from "./paths.mjs";
import "./styles.css";
import "./themes.css";
import "./home.css";

// Each site section gets one card. Add new sections here as they ship.
const SECTIONS = [
  {
    id: "teambuilder",
    href: siteUrl("teambuilder/"),
    title: "Teambuilder",
    eyebrow: "BUILD & ANALYSE",
    icon: Users,
    description:
      "Search every Pokémon with advanced filters, build Showdown-ready teams for the current regulation and check your team’s matchups.",
    features: [
      [Search, "Pokémon explorer"],
      [Users, "Set editor & Showdown export"],
      [Shield, "Coverage, speed tiers & threats"],
    ],
  },
  {
    id: "ratings",
    href: siteUrl("ratings/"),
    title: "Player Ratings",
    eyebrow: "COMPETE & COMPARE",
    icon: Trophy,
    description:
      "Glicko-2 ratings for every VGC Masters player since the 2024 season, with profiles, matchups, teams and tournament results.",
    features: [
      [TrendingUp, "Leaderboard & rating history"],
      [Medal, "Records, rivals & upsets"],
      [CalendarDays, "Tournament standings & teams"],
    ],
  },
];

function Home() {
  return (
    <>
      <header className="app-header">
        <Brand />
        <nav className="main-nav" aria-label="Site sections">
          <a className="active" href={siteUrl("")} aria-current="page">
            <HomeIcon size={17} />
            <span>Home</span>
          </a>
          {SECTIONS.map(({ id, href, title, icon: Icon }) => (
            <a key={id} href={href}>
              <Icon size={17} />
              <span>{title}</span>
            </a>
          ))}
        </nav>
        <div className="header-right">
          <ThemeSelector />
        </div>
      </header>
      <main className="home">
        <section className="home-hero">
          <div className="home-hero-copy">
            <div className="eyebrow">{SITE_NAME.toUpperCase()} · VGC RESOURCE</div>
            <h1>Welcome</h1>
            <p>
              Below are tools I found helpful or entertaining that I couldn't find elsewhere.
              Enjoy!
            </p>
          </div>
          <div className="home-hero-art" aria-hidden="true">
            <img src={LOGO_URL} alt="" width="220" height="220" />
          </div>
          <svg className="home-waves" viewBox="0 0 1200 80" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 40 C150 10 300 70 450 40 S750 10 900 40 1100 70 1200 40 V80 H0Z" />
            <path d="M0 55 C200 30 350 80 600 55 S1000 30 1200 58 V80 H0Z" />
          </svg>
        </section>
        <section className="home-sections" aria-labelledby="sections-title">
          <h2 id="sections-title">Tools</h2>
          <div className="section-cards">
            {SECTIONS.map(({ id, href, title, eyebrow, icon: Icon, description, features }) => (
              <a key={id} className="section-card" href={href}>
                <span className="section-card-icon">
                  <Icon size={24} />
                </span>
                <span className="eyebrow">{eyebrow}</span>
                <strong>{title}</strong>
                <p>{description}</p>
                <ul>
                  {features.map(([FIcon, label]) => (
                    <li key={label}>
                      <FIcon size={14} aria-hidden="true" />
                      {label}
                    </li>
                  ))}
                </ul>
                <span className="section-card-cta">
                  Open {title.toLowerCase()} <ArrowRight size={16} />
                </span>
              </a>
            ))}
          </div>
        </section>
        <footer className="app-footer home-footer">
          <span>{SITE_NAME}</span>
          <span>
            Unofficial Pokémon fan project. Not affiliated with Nintendo, Game
            Freak, Creatures, or The Pokémon Company.
          </span>
        </footer>
      </main>
    </>
  );
}

createRoot(document.getElementById("root")).render(<Home />);
