# SQL Time Machine

An interactive, zero-dependency **SQL Execution Phase Stepper & Time-Travel Debugger** that lets you scrub backward and forward through the *actual logical execution order* of a SQL query:

`FROM` → `JOIN` → `WHERE` → `GROUP BY` → `HAVING` → `SELECT` → `DISTINCT` → `ORDER BY` → `LIMIT`

At every step, see exactly **which rows survived**, **which rows were dropped**, and **why**.

## Features
- Pure-JS tracing SQL engine (`engine.js`) supporting `SELECT`, `DISTINCT`, `INNER`/`LEFT JOIN ... ON`, `WHERE` (`=`, `!=`, `<`, `>`, `<=`, `>=`, `AND`, `OR`, `LIKE`, `IN`, `IS [NOT] NULL`), `GROUP BY`, `HAVING`, `COUNT`/`SUM`/`AVG`/`MIN`/`MAX`, `ORDER BY`, and `LIMIT`.
- Keyboard-first timeline scrubber (`←` / `→` arrows + Auto-Play mode).
- Built-in sample `users` and `orders` dataset + preset queries.
- Runs completely offline in any browser - no server or database needed.

## Run Locally
Open `index.html` in your browser, or run the unit tests:

```bash
node --test engine.test.js
```

## License
MIT © Zahid Hussain
