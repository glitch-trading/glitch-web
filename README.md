# glitch-web

The glitch research dashboard, landing page and guide site. It talks to the core
feeds and Lab servers from [glitch-trading/glitch-core](https://github.com/glitch-trading/glitch-core)
on the same origin. Charts come from [glitch-charting](https://github.com/glitch-trading/glitch-charting).

## Develop

```sh
pnpm install --ignore-scripts
pnpm build              # then serve dist/ from core: glitch-feeds serve ... --web-dir ../glitch-web/dist
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

The guide pages are written in core under `docs/guide/`. `pnpm docs:build` and the
guide test read them from a core checkout: `../glitch-core` next to this repository, or
the path in `GLITCH_CORE_DIR`.

## Lab reports

Strategies includes the dashboard strategy catalog and read-only Lab studies.
Run details open at `/strategies/lab/{id}` and the hypothesis journal opens at
`/strategies?view=gates`. Series quality opens at `/data/quality`.
Route `/api/lab/*` to Lab with the prefix intact. The dashboard and its
strategy APIs go to feeds on the same origin. The coverage and calibration
links navigate to HTML reports at `/api/lab/coverage` and
`/api/lab/calibration/{run_id}` through the same Lab proxy rule.
The dashboard shows errors independently for each upstream.

To exercise all Lab pages with deterministic inputs, seed a new or empty
directory and serve it with the built dashboard:

```sh
glitch-lab seed-mock /tmp/glitch-lab-mock
glitch-lab serve /tmp/glitch-lab-mock --web-dir web/dist
```

Open `/strategies/lab/1` or `/strategies?view=gates` on the listener address. The seeded directory has its own registry and mock marker. Lab parses
the input files through its regular report readers and labels the responses
and dashboard as mock. Use a fresh directory to seed again.

### Strategy evidence

A dashboard strategy's Evidence tab links to the read-only Lab records with the
same recorded strategy ID. The Backtests tab keeps the dashboard's job history
and result comparison. Registry records mirrored from dashboard backtests are
labelled in the catalog's Backtests view and are excluded from Imported studies.

Native Lab studies show journaled gate results and trial entries for the exact
declaration hash in Evidence. Inspection records describe data windows and are
labelled registry-wide. Imported studies retain their archived evidence.

### Container operations

The Services window has two tabs: Services (`/services`) and Containers (`/containers`). Each inventory row opens
`/containers/{name}`, with Logs and Terminal under the same container path.
The admin gateway must authenticate requests to `/containers`, `/containers/*`,
`/system`, `/system/*`, and `/api/system/*`. After authenticating page requests,
serve the dashboard index with the requested URL intact and without caching.
Route the API requests to the separately authenticated container service from
#520. The gateway owns the service authentication header. The browser only
makes same-origin admin API GETs, with redirects and caching disabled.

The container service from #520 (`crates/glitch-host` in glitch-core) provides
these wire shapes:

- `GET /api/system/containers` returns the inventory array, directly or under
  `containers`. Use canonical Docker names without the leading slash for
  container links and log sources. Fields include `name`, `image`, `state`,
  `health`, `since`, `created`, `restarts`, `cpu`, `memory`, and `ports`. Use
  null for unavailable measurements.
- `GET /api/system/logs` uses `source=container:<name>`, `since` as a relative
  duration (`15m`, `1h`, `24h`, `7d`), search text in `q`, and `limit=500`.
  It returns chronological string `lines`, a `cursor`, `truncated`, and `status`.
  The cursor identifies the last consumed checkpoint. The dashboard displays
  when the selected window reached a limit. It cancels snapshot bodies that
  exceed 2,000,000 bytes. The service withholds message bodies and shows fixed
  summaries for recognized events, so search only matches those summaries.
- Follow uses the same filters, `follow=1`, and the last cursor. Return one
  bounded UTF-8 `text/event-stream` window with the JSON page in the `end`
  event. The status tells the browser whether the window completed, more data
  remains, or the cursor could not advance. The browser reconnects on normal
  completion and stops on a non-advancing limit or an unexpected disconnect.
  Disable proxy buffering and caching for this route.
- `GET /api/system/terminal` returns `{configured,url}`. The terminal service
  must enforce its own access policy. The dashboard links to an operator-provided
  HTTPS URL on a separate hostname with the selected name in the `container`
  query parameter. The terminal checks the name against its allowed running
  inventory and still requires an explicit Connect action to open a shell inside
  that container.

There is no container demo response. The development server can render the page
shell, but inventories, logs, and the terminal link require the admin API.

## Crypto companies

The feeds dashboard serves `/markets/companies` and `/markets/companies/{id}`.
The directory is informational. Equity tickers are profile identifiers.

- Running feeds with `--mock` serves an offline fixture and marks responses and
  pages **MOCK DATA**. For a regular feeds process, set
  `GLITCH_COMPANIES_ENABLED=1` in its environment to serve the curated snapshot.
  The snapshot does not poll external sources.
- Edit `config/companies.toml` and rebuild to change the curated snapshot. Each
  displayed fact has a source and a UTC check date. For `unknown`, the source
  records what was reviewed without establishing the value. IDs and asset
  class are registry metadata. Jurisdiction refers to the profile entity,
  rather than every entity operating the brand.
- `GET /api/companies` accepts `type` and `q`. Search matches the ID, name,
  aliases, token symbols and equity identifier. `GET /api/companies/{id}`
  returns the profile, related venue references and up to five recent articles
  from the News API's company filter. `recent_news: null` means the News API was
  unavailable. Venue data availability follows the dashboard's market configuration.

## Crypto news

Open `/markets/news` for headline search, asset and company filters, and source
health. The mock feeds service replays local RSS and Atom files through the same
parser as the live collector. Mock headlines are labeled and link to example
domains.

Live news is opt-in. Set `GLITCH_NEWS_CONFIG` to an operator copy of
`config/news-sources.toml`, review the linked publisher terms, and enable only
the intended sources. The service polls enabled sources every 15 minutes using
conditional HTTPS requests. It refuses redirects and uses public IPv4 publisher
addresses. It stops each polling cycle at the first HTTP 429 and honors the
shared cooldown. Publisher article pages are opened only by the reader.

The process keeps up to 200 recent headlines per source for 14 days. The cache
rebuilds at restart. Publisher HTML, article bodies, and credentials are excluded
from the cache. Assets are tagged against the crypto alias list. Company filters tag a short static
list of Companies catalog IDs (`coinbase`, `kraken`); other catalog companies
show no articles until the list is extended. News and company profiles cover
crypto only. RWA market data and research are in scope independently.
