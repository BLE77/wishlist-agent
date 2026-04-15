# WANT! DESIGN.md

## 1. Visual Theme & Atmosphere

WANT! should feel like a premium consumer product, not a wallet dashboard and not a hackathon prototype.

Primary mood:
- editorial
- desirable
- sharp
- slightly fashion-forward
- high-trust without looking institutional

The first impression should be:
- "paste the thing you want"
- "the agent handles the annoying part"
- "crypto is the rail, not the personality"

This product is about desire, curation, and control. The interface should feel calm, expensive, and legible. Technical details belong in secondary surfaces, never in the hero.

Core positioning:
- WANT! is a crypto-funded AI personal shopper
- the user pastes an item first
- the user answers fit / variant questions
- the user signs in with Base only when saving
- the OWS treasury stays behind the scenes

## 2. Color Palette & Roles

Use a warm-light palette with one accent color only.

Primary palette:
- `Canvas`: `#f5f0e8`
- `Paper`: `#fbf8f2`
- `Ink`: `#111111`
- `Soft Ink`: `#4f4a43`
- `Hairline`: `#ddd4c7`
- `Panel`: `#f1ebe1`
- `Accent Blue`: `#2f5fe8`

Optional support tones:
- `Cocoa`: `#201b17`
- `Muted Blue`: `#dce6ff`

Color usage rules:
- use off-white or warm cream as the main background
- use near-black for hero headlines
- use accent blue only for primary CTA, tiny highlights, and focused states
- never introduce extra bright colors just to make sections feel different
- avoid purple, neon glow, and crypto-gradient styling

## 3. Typography Rules

Typography should feel branded and premium, not SaaS-generic.

Recommended stack:
- display: `Cabinet Grotesk`, `Satoshi`, or `Space Grotesk`
- body: `Instrument Sans`, `Geist`, or `Inter` only as a low-priority fallback
- monospace: `Geist Mono` or `JetBrains Mono`

Special brand rule:
- the word `WANT!` can use a more expressive face only if it still feels premium and crisp
- if `Vipnagorgialla` is used, use it only for the single hero wordmark or rare brand moments
- never use the expressive font for long paragraphs, forms, or dashboard UI

Hierarchy:
- hero wordmark: oversized, black, tight tracking
- main headline: bold, compact, left-aligned
- supporting copy: short, warm, readable
- labels: small uppercase or small-caps, restrained

## 4. Layout Principles

The landing experience must be simple and direct.

Above the fold should contain:
- the brand
- one hero statement
- one input-first action
- one supporting explanation

Landing-page rules:
- the hero should lead with desire and action, not auth
- the first visible workflow should be "paste a link"
- there should not be a "features" section above the first action
- there should not be a "how it works" section crowding the hero
- there should not be wallet metrics, treasury network labels, or policy copy near the top

Preferred structure:
1. compact top nav
2. hero with `Paste what you WANT!`
3. immediate paste/input module
4. lightweight supporting note about sign-in happening later
5. only then optional secondary explanation

Grid guidance:
- desktop: asymmetric split layout is good, but keep the left column dominant
- mobile: strict one-column stack, generous spacing
- avoid three identical marketing cards in a row

## 5. Depth & Elevation

Use very little elevation.

Surface rules:
- favor clean panels with light borders over stacked heavy cards
- use soft shadows only when a surface truly needs separation
- inputs and panels should feel tactile, not glossy
- avoid dark glassmorphism, blur overload, or crypto-console chrome

Recommended surface treatment:
- background: warm matte canvas
- form blocks: soft paper panels with subtle border
- primary CTA: solid accent blue with crisp type

## 6. Component Styling

### Navigation
- minimal
- left brand, right one or two useful links max
- no "Features" / "How it Works" top-nav clutter
- primary nav action should support the first workflow, not generic marketing

### Hero
- hero headline must be left-aligned
- short and direct
- preferred tone: `Paste what you WANT!`
- avoid slogans that sound like startup copy

### CTA Buttons
- primary CTA should be visually obvious
- button copy should be plain:
  - `Paste link to get started`
  - `Preview item`
  - `Save to wishlist`
- no jargon like:
  - protocol
  - initialize
  - execution route
  - phase 1 / phase 2

### Inputs and Forms
- forms must feel simple and consumer-friendly
- initial intake should ask only what matters:
  - link
  - size
  - color / finish
  - budget
  - short notes if needed

Do not expose advanced operational controls in the first-step form:
- no `execution route`
- no `target reserve`
- no `priority`
- no `x402 payment target URL`

Those belong in internal logic or advanced owner settings, not the first-run UI.

### Auth
- auth should appear after preview, not before
- Base wallet sign-in should be explained in one short sentence
- OWS should not dominate the copy
- auth should feel like a continuation of the product, not a locked admin wall

### Owner Dashboard
- should feel like a shopper control room
- group content by task:
  - item intake
  - treasury funding
  - pending approvals
  - active purchase attempts
- do not surface raw infrastructure language unless needed for a real decision

### Public Gift Page
- should feel simple, friendly, and shareable
- normal people should understand it immediately
- item progress and funding status should be obvious
- keep crypto mechanics secondary

## 7. Motion & Interaction

Motion should be subtle and expensive.

Use:
- soft reveal on load
- button press compression
- gentle panel fade/slide
- tasteful hover response

Avoid:
- loud parallax
- floating blobs
- shiny dashboard animations
- any animation that makes the page feel like a web3 promo site

## 8. Voice & Copy

Tone:
- confident
- minimal
- concrete
- not overexplained

Good copy:
- `Paste what you WANT!`
- `Start with the item. Sign in when you're ready to save it.`
- `Tell the agent the size, color, and budget that matter.`
- `Approve the final cart before money moves.`

Avoid:
- `Initialize protocol`
- `Data entry`
- `Execution route`
- `One signature unlocks the private shopper dashboard`
- `Phase 1` / `Phase 2`
- long explanations of treasury, policy, or network near the hero

## 9. Do's and Don'ts

Do:
- keep the first screen emotionally clear
- let the paste field do the work
- make the product feel consumer-first
- use whitespace confidently
- make the interface feel easier than normal shopping

Do not:
- design this like a devtool
- overexplain Base, OWS, x402, or policy at the top
- use dashboard stats as decoration
- add multiple competing sections above the main action
- turn the landing page into a technical FAQ

## 10. Responsive Behavior

Mobile is critical.

Mobile rules:
- hero should collapse to one strong headline and one field fast
- the first action must stay visible without endless scrolling
- forms should be stacked and obvious
- avoid side-by-side micro-cards on phones
- keep touch targets large and clean

Desktop rules:
- use asymmetry carefully
- let the left column carry the main narrative
- right-side art or support panel is allowed, but it cannot overpower the action

## 11. Page-Specific Direction

### Public Landing
- lead with `Paste what you WANT!`
- show the paste field immediately
- one line explaining that login comes later
- keep supporting explanation minimal

### Preview / Clarification Step
- feel like a smart product assistant, not a back-office form
- questions should be phrased simply
- example:
  - `A few quick questions`
  - `What size do you want?`
  - `What color matters?`

### Wallet Save Step
- explain in one line:
  - `Use your Base wallet to save this wishlist and open your private dashboard.`
- no metric grid
- no auth dashboard wall

### Owner Dashboard
- simplify around action
- highlight:
  - waiting for funds
  - ready for approval
  - purchase in progress
- keep the user focused on the next step

## 12. Agent Prompt Guide

If an AI design/coding agent uses this file, it should follow these instructions:

- build a premium consumer landing page for `WANT!`
- make the hero lead with `Paste what you WANT!`
- put the paste/input workflow above the fold
- delay wallet sign-in until after preview
- hide advanced payment-routing fields from first-time item entry
- avoid web3 dashboard tropes
- make the design feel more like a product launch than a crypto tool

Quick summary for agents:
- brand: premium personal shopper
- mood: editorial, simple, desirable
- palette: cream, black, one cobalt accent
- structure: hero first, paste field first, auth later
- anti-patterns: dashboard metrics, protocol words, feature-card clutter
