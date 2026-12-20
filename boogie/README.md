<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/789eada6-b779-4ce2-a9cf-5e2034c0aa23

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

## Backtesting controls

- Import historical candle data, then use the replay controls to step through it without revealing later candles.
- Use the two chart timeframe selectors and the drawing toolbar for multi-timeframe analysis.
- Drag the divider between charts to resize them; drag the divider above the positions panel to resize that panel.
- The Order Ticket includes an account/risk calculator. Enter your balance, risk percentage, stop and target; use **Calculate trade size from risk** to calculate a suggested size.
- The account calculator is an estimate, not a broker margin/liquidation simulator. Contract specifications, quote-currency conversion, spread, commission and slippage can change real results.
- Charts start with no moving-average indicators enabled.
