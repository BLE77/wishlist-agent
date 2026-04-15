# Landing Page Overrides

> **PROJECT:** WANT!
> **Page Type:** Landing / Marketing
> **Purpose:** Make the first screen feel desirable, direct, and consumer-facing instead of technical.

This file overrides the generated master design system for the public landing page.

---

## Core Direction

The generated `Feature-Rich Showcase` / `Liquid Glass` recommendation is **not** the right fit for WANT!.

Use this direction instead:
- **Primary style:** Exaggerated Minimalism
- **Secondary structure:** Swiss Modernism 2.0
- **Supporting flavor:** Editorial Grid / Magazine

This means:
- oversized typography
- strong negative space
- one clear action
- asymmetric but disciplined layout
- almost no decorative effects

Do **not** make the landing page feel like:
- premium SaaS
- crypto dashboard
- feature-tour product page
- liquid glass experiment

---

## Above-the-Fold Rules

The first visible screen must contain:
1. compact nav
2. brand
3. hero statement
4. paste-link action
5. short supporting explanation

The first screen must **not** contain:
- features grid
- how-it-works section
- auth metrics
- treasury network stats
- testimonial carousel
- dashboard language

Preferred hero copy:
- `Paste what you WANT!`

Preferred supporting copy:
- `Start with the item. Tell the agent the size, color, and budget that matter. Sign in only when you're ready to save it.`

---

## Layout Overrides

- **Max Width:** 1360px
- **Desktop Layout:** Left-heavy asymmetric split
- **Mobile Layout:** Strict single column
- **Hero Alignment:** Left aligned only
- **Visual Weight:** 70% headline/action, 30% supporting art/surface

Use:
- large empty space
- oversized type
- simple stacked actions
- soft supporting surface for the input

Avoid:
- centered hero
- three-card rows
- equal-width feature tiles
- multiple stacked marketing sections above the form

---

## Typography Overrides

Override the master typography.

- **Display / Hero:** Satoshi, Cabinet Grotesk, or Space Grotesk
- **Body:** Instrument Sans, Geist, or Suisse-style sans
- **Weight:** very bold for hero, restrained elsewhere

Hero type rules:
- large
- tight tracking
- high contrast
- black / near-black only

Avoid:
- soft rounded ecommerce type
- friendly generic SaaS lettering
- too many font treatments on one screen

---

## Color Overrides

Override the master color usage.

Landing palette:
- background: warm cream / paper
- text: near-black
- accent: one cobalt blue only
- border: warm grey

Suggested roles:
- hero background: `#f5f0e8`
- main text: `#111111`
- secondary text: `#5b544c`
- CTA blue: `#2f5fe8`
- soft border: `#ddd4c7`

Do not use:
- glass rainbow effects
- iridescent gradients
- chromatic aberration
- cold grayscale corporate look

---

## Component Overrides

### Nav
- left: brand only
- right: one lightweight public link max
- one clear utility action max
- no `Features`
- no `How it Works`

### Hero
- hero word should dominate
- the copy should feel immediate and non-technical
- supporting paragraph should be short
- the input/paste module should be visible immediately

### Paste Module
- treat it as the main product surface
- one line to explain what happens next
- no infrastructure language
- make it feel like the product already started

### Auth
- auth explanation comes later and stays small
- Base wallet should be described as identity only
- do not create an auth wall aesthetic

---

## Motion Overrides

- keep motion subtle
- button press response is enough
- small fade/slide reveals are enough
- avoid looping blobs or over-animated hero ornaments

---

## Forbidden Landing Patterns

- `Feature-Rich Showcase`
- `Hero > Features > CTA`
- `Dynamic hero personalized by segment`
- testimonial-heavy SaaS landing composition
- liquid-glass promo styling
- metric cards under the hero

---

## Implementation Notes

If rebuilding the landing page:
- start with the hero and paste form only
- remove extra sections before adding new ones
- keep the funnel:
  - paste link
  - preview item
  - answer quick questions
  - sign in to save

The page should feel closer to:
- premium editorial commerce
- fashion-forward consumer product
- minimalist shopping tool

Not closer to:
- fintech dashboard
- infra SaaS
- AI launch template
