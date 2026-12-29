# AGENTS Guidelines

## Introduction

This is a modern personal static blog website based on Astro 7 framework.

This project was created by [@ittuann](https://github.com/ittuann) and released as open source under the AGPL-3.0 license in [the GitHub repository](https://github.com/ittuann/blog.ittuann.com).

## Tech Stack

- Framework: Astro 7, with React integration, TypeScript
- Styling: Tailwind CSS 4
- Components: shadcn/ui, Magic UI, React Bits
- Animation: Motion
- State Management: Zustand
- Icons: Tabler
- Package Manager: pnpm 10

## Commands

```bash
pnpm dev          # Start local Astro dev server
pnpm build        # Build production site to ./dist/
pnpm check        # Run Astro check types
pnpm preview      # Preview the build locally
pnpm format       # Run Prettier formatting
```

## Project Structure

- `src/components/` — shared components (e.g., PostsCard, HighlightLink). Path alias `@/components`.
- `src/components/ui/` — shadcn/ui, Magic UI and React Bits components.
- `src/components/layouts/` — site layout shell (e.g., Layout, Header, Footer).
- `src/components/home/` — homepage sections (e.g., Hero, Featured Posts, Recent Posts).
- `src/styles/global.css` — Tailwind CSS setup and shadcn/ui CSS variables.
- `src/content.config.ts` — content collection definitions and frontmatter schema.
- `src/pages/` — file-based routing.
- `src/pages/posts/[...slug].astro` — blog post route handler.
- `src/content/posts/` — Markdown/MDX blog posts.
- `src/assets/` — images used in Markdown/MDX blog posts.

## UI/UX Design

The UI/UX design philosophy of this website emphasizes creativity and uniqueness.

The website features smooth motion-driven animations throughout.
Interaction design feels tactile and responsive, with motion design that provide attractive effects.

Show off your design capabilities to the fullest.

Always aim to:
- Ensure layouts are responsive and usable across devices.
- Make deliberate, creative design choices (layout, motion, interaction details, and typography) that express the design system’s personality instead of producing a generic or boilerplate UI.

## UI/UX Styling Rules

Use **Tailwind CSS 4**.

**Only use `shadcn/ui` CSS variables** defined in `src/styles/global.css`. Match the nearest **shadcn primitive**, do not add external or custom color palettes.
Always use predefined color variables (e.g., primary, primary-foreground, etc.) and utility classes (e.g., radius-xl, text-lg, shadow-md, etc.), to maintain UI consistency.
Never hardcoded hex value colors or absolute pixel values.

Most color variables come in pairs: a surface and a foreground that meets contrast on it, and always use them together.

| Role                                     | Use it for                                                  | Don't use it for                                    |
| ---------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------- |
| `background` / `foreground`              | App canvas, default text                                    | Cards, popovers, sidebar (have their own)           |
| `card` / `card-foreground`               | Panels lifted off the canvas                                | The canvas itself                                   |
| `popover` / `popover-foreground`         | Floating menus, dropdowns, hovercards                       | Inline UI                                           |
| `primary` / `primary-foreground`         | The single affirmative action in a flow (Save, Confirm)     | Decorative accents; hover states; secondary actions |
| `secondary` / `secondary-foreground`     | Lower-emphasis actions next to a primary                    | The affirmative action                              |
| `muted` / `muted-foreground`             | De-emphasized text, captions, placeholders, disabled chrome | Body copy; primary actions                          |
| `accent` / `accent-foreground`           | Hover/active backgrounds for ghost buttons and list rows    | Solid filled buttons (use `secondary` instead)      |
| `destructive` / `destructive-foreground` | Delete, discard, irreversible-action buttons; error states  | Cancel buttons (Cancel is not destructive)          |
| `border`                                 | All hairlines: dividers, input outlines, card edges         | Heavy emphasis; that's `ring`                       |
| `input`                                  | Form field background only                                  | Anywhere outside form fields                        |
| `ring`                                   | Focus-visible outlines, active selection halos              | Persistent decoration                               |

Directory `src/components/ui/` is only used to contain shadcn/ui (Magic UI and React Bits) components code.

No `tailwind.config.*` file.

The `@theme` directive in `global.css`.

Dark mode is toggled via the `.dark` class on the root element, stored in `localStorage` under the `theme` key (you can refer to see `ThemeToggle.tsx` and the inline script in `BaseHead.astro`).

## Coding & Component Conventions

- React components use `.tsx`. Astro components use `.astro`. React components are hydrated via `client:idle` or `client:visible`.

- `.astro` Astro components mainly for static rendering. `.tsx` React components mainly for interactivity.

- shadcn components are configured via `components.json`. With additional registries Magic UI and React Bits.

- Animations mainly use the `motion/react` library.

- Client-side state uses `zustand` (`create` from `zustand`). Co-locate the store in the component file when the state is local to one component; create a dedicated `src/store/` file only when state is shared across multiple components.

- Need to write code comments.

- You can take more time, no problem it's not urgent, and I prefer it to have high code quality and polished results. Don't compromise quality.

## Markdown Posts frontmatter

Defined in `src/content.config.ts`. Blog posts use a Zod schema with these frontmatter fields:

| Field         | Required | Notes      |
| ------------- | -------- | ---------- |
| `title`       | yes      |            |
| `description` | yes      |            |
| `pubDate`     | yes      |            |
| `updatedDate` | no       |            |
| `tags`        | yes      | `string[]` |
| `category`    | yes      | `string[]` |
| `pinned`      | no       | number; higher ranks higher in homepage featured section |
| `heroImage`   | no       |            |
