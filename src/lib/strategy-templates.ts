import { FLAT_SOURCE, MOMENTUM_SOURCE, STARTER_SOURCE } from "./strategy-blocks.ts"

export const templates = {
  "Flat baseline": FLAT_SOURCE,
  "Hourly momentum": MOMENTUM_SOURCE,
}

export const allTemplates: Record<string, string> = { ...templates, "Block starter": STARTER_SOURCE }
