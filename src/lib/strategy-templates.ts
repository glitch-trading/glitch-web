import { STARTER_SOURCE } from "./strategy-blocks.ts"

export const templates = {
  "Flat baseline": `from array import array

class Flat:
    def signal(self, batch, params):
        return array("b", [0] * len(batch.candles))
`,
  "Hourly momentum": `from array import array

class Momentum:
    def signal(self, batch, params):
        candles = batch.candles
        signals = array("b")
        for i, candle in enumerate(candles):
            rising = i > 0 and candle.close > candles[i - 1].close
            signals.append(1 if rising else 0)
        return signals
`,
}

// The block starter is a template too: a 24-bar breakout written in the form the block editor reads.
export const allTemplates: Record<string, string> = { ...templates, "Block starter": STARTER_SOURCE }
