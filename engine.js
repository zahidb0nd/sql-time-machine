// Pure-JS SQL execution engine that records every logical phase snapshot
// for visual time-travel debugging. Works in both Browser and Node.js.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SQLTimeMachine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const SAMPLE_DB = {
    users: [
      { id: 1, name: 'Aarav', city: 'Bengaluru', tier: 'pro' },
      { id: 2, name: 'Maya', city: 'Mumbai', tier: 'free' },
      { id: 3, name: 'Zahid', city: 'Bengaluru', tier: 'pro' },
      { id: 4, name: 'Priya', city: 'Delhi', tier: 'pro' },
      { id: 5, name: 'Rohan', city: 'Mumbai', tier: 'free' },
      { id: 6, name: 'Neha', city: 'Bengaluru', tier: 'free' },
    ],
    orders: [
      { order_id: 101, user_id: 1, category: 'electronics', amount: 1200, status: 'paid' },
      { order_id: 102, user_id: 1, category: 'books', amount: 45, status: 'paid' },
      { order_id: 103, user_id: 2, category: 'books', amount: 60, status: 'refunded' },
      { order_id: 104, user_id: 3, category: 'electronics', amount: 850, status: 'paid' },
      { order_id: 105, user_id: 3, category: 'coffee', amount: 35, status: 'paid' },
      { order_id: 106, user_id: 4, category: 'electronics', amount: 420, status: 'paid' },
      { order_id: 107, user_id: 4, category: 'books', amount: 90, status: 'paid' },
      { order_id: 108, user_id: 5, category: 'coffee', amount: 25, status: 'paid' },
    ],
  };

  function stripSemi(sql) {
    return sql.trim().replace(/;+\s*$/, '').replace(/\s+/g, ' ');
  }

  function parseQuery(sql) {
    const clean = stripSemi(sql);
    const re = /^SELECT\s+(DISTINCT\s+)?(.+?)\s+FROM\s+(\w+)(?:\s+(?:AS\s+)?(\w+))?(?:\s+(LEFT|INNER)?\s*JOIN\s+(\w+)(?:\s+(?:AS\s+)?(\w+))?\s+ON\s+(.+?))?(?:\s+WHERE\s+(.+?))?(?:\s+GROUP\s+BY\s+(.+?))?(?:\s+HAVING\s+(.+?))?(?:\s+ORDER\s+BY\s+(.+?))?(?:\s+LIMIT\s+(\d+))?$/i;
    const m = clean.match(re);
    if (!m) {
      throw new Error('Could not parse SQL. Supported clauses: SELECT [DISTINCT] ... FROM ... [INNER|LEFT JOIN ... ON ...] [WHERE ...] [GROUP BY ...] [HAVING ...] [ORDER BY ...] [LIMIT N]');
    }
    const reserved = new Set(['WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'INNER', 'LEFT', 'JOIN', 'ON']);
    let baseAlias = m[4] || m[3];
    if (reserved.has(baseAlias.toUpperCase())) baseAlias = m[3];
    return {
      distinct: Boolean(m[1]),
      select: splitTopComma(m[2]),
      fromTable: m[3],
      fromAlias: baseAlias,
      joinType: m[6] ? (m[5] ? m[5].toUpperCase() : 'INNER') : null,
      joinTable: m[6] || null,
      joinAlias: m[7] || m[6] || null,
      joinOn: m[8] || null,
      where: m[9] || null,
      groupBy: m[10] ? splitTopComma(m[10]) : null,
      having: m[11] || null,
      orderBy: m[12] ? splitTopComma(m[12]) : null,
      limit: m[13] ? parseInt(m[13], 10) : null,
    };
  }

  function splitTopComma(s) {
    const out = [];
    let cur = '', depth = 0, quote = null;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if ((ch === "'" || ch === '"') && s[i - 1] !== '\\') {
        quote = quote === ch ? null : (quote || ch);
      } else if (!quote) {
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
        else if (ch === ',' && depth === 0) {
          out.push(cur.trim());
          cur = '';
          continue;
        }
      }
      cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  function parseLiteral(tok) {
    const t = tok.trim();
    if (/^NULL$/i.test(t)) return null;
    if (/^true$/i.test(t)) return true;
    if (/^false$/i.test(t)) return false;
    if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) {
      return t.slice(1, -1);
    }
    if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
    return undefined;
  }

  function getVal(row, expr) {
    const t = expr.trim();
    const lit = parseLiteral(t);
    if (lit !== undefined) return lit;
    if (t in row) return row[t];
    const short = t.includes('.') ? t.split('.').pop() : t;
    if (short in row) return row[short];
    const lower = t.toLowerCase();
    for (const k of Object.keys(row)) {
      if (k.toLowerCase() === lower || k.toLowerCase().endsWith('.' + lower)) return row[k];
    }
    return undefined;
  }

  function evalAtom(row, expr) {
    const e = expr.trim();
    let m;
    if ((m = e.match(/^(.+?)\s+IS\s+NOT\s+NULL$/i))) return getVal(row, m[1]) != null;
    if ((m = e.match(/^(.+?)\s+IS\s+NULL$/i))) return getVal(row, m[1]) == null;
    if ((m = e.match(/^(.+?)\s+LIKE\s+('[^']*'|"[^"]*")$/i))) {
      const v = String(getVal(row, m[1]) ?? '');
      const pat = m[2].slice(1, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.');
      return new RegExp('^' + pat + '$', 'i').test(v);
    }
    if ((m = e.match(/^(.+?)\s+IN\s*\((.+)\)$/i))) {
      const v = getVal(row, m[1]);
      const items = splitTopComma(m[2]).map(parseLiteral);
      return items.includes(v);
    }
    if ((m = e.match(/^(.+?)\s*(!=|<>|>=|<=|=|>|<)\s*(.+)$/))) {
      const l = getVal(row, m[1]);
      const r = getVal(row, m[3]);
      if (l == null || r == null) return false;
      switch (m[2]) {
        case '=': return l == r;
        case '!=':
        case '<>': return l != r;
        case '>': return Number(l) > Number(r);
        case '<': return Number(l) < Number(r);
        case '>=': return Number(l) >= Number(r);
        case '<=': return Number(l) <= Number(r);
      }
    }
    return Boolean(getVal(row, e));
  }

  function evalCondition(row, cond) {
    if (!cond) return true;
    const orParts = cond.split(/\s+OR\s+/i);
    return orParts.some((orPart) => {
      const andParts = orPart.split(/\s+AND\s+/i);
      return andParts.every((p) => evalAtom(row, p));
    });
  }

  function prefixRow(row, alias) {
    const out = {};
    for (const [k, v] of Object.entries(row)) {
      out[`${alias}.${k}`] = v;
    }
    return out;
  }

  function evalAgg(rows, rawExpr) {
    const e = rawExpr.trim();
    const m = e.match(/^(COUNT|SUM|AVG|MIN|MAX)\s*\(\s*(\*|.+?)\s*\)$/i);
    if (!m) return rows.length ? getVal(rows[0], e) : null;
    const fn = m[1].toUpperCase();
    const arg = m[2].trim();
    if (fn === 'COUNT') {
      if (arg === '*') return rows.length;
      return rows.filter((r) => getVal(r, arg) != null).length;
    }
    const vals = rows.map((r) => Number(getVal(r, arg))).filter((v) => !Number.isNaN(v));
    if (!vals.length) return null;
    if (fn === 'SUM') return Math.round(vals.reduce((a, b) => a + b, 0) * 100) / 100;
    if (fn === 'AVG') return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100;
    if (fn === 'MIN') return Math.min(...vals);
    if (fn === 'MAX') return Math.max(...vals);
    return null;
  }

  function parseSelectItem(item) {
    const m = item.match(/^(.+?)\s+AS\s+(\w+)$/i);
    if (m) return { expr: m[1].trim(), alias: m[2].trim() };
    return { expr: item.trim(), alias: item.trim() };
  }

  function findTable(db, name) {
    const key = Object.keys(db).find((k) => k.toLowerCase() === name.toLowerCase());
    if (!key) throw new Error(`Unknown table: ${name}`);
    return db[key];
  }

  function cleanDisplayRow(row) {
    const out = {};
    for (const [k, v] of Object.entries(row)) {
      if (k.startsWith('__')) continue;
      out[k] = v;
    }
    return out;
  }

  function executeWithTrace(sql, db = SAMPLE_DB) {
    const q = parseQuery(sql);
    const steps = [];

    // 1. FROM
    const baseTable = findTable(db, q.fromTable);
    let rows = baseTable.map((r) => prefixRow(r, q.fromAlias));
    steps.push({
      phase: 'FROM',
      clause: `FROM ${q.fromTable}${q.fromAlias !== q.fromTable ? ' ' + q.fromAlias : ''}`,
      summary: `Loaded ${rows.length} rows from "${q.fromTable}".`,
      kept: rows.length,
      dropped: 0,
      rows: rows.map((r) => ({ data: cleanDisplayRow(r), status: 'kept', note: 'base table row' })),
    });

    // 2. JOIN
    if (q.joinTable) {
      const rightTable = findTable(db, q.joinTable);
      const joinedRows = [];
      const traceRows = [];
      const nullRight = {};
      if (rightTable.length) {
        for (const k of Object.keys(rightTable[0])) nullRight[`${q.joinAlias}.${k}`] = null;
      }
      for (const lRow of rows) {
        let matched = false;
        for (const rRaw of rightTable) {
          const rRow = prefixRow(rRaw, q.joinAlias);
          const merged = { ...lRow, ...rRow };
          if (evalCondition(merged, q.joinOn)) {
            matched = true;
            joinedRows.push(merged);
            traceRows.push({ data: cleanDisplayRow(merged), status: 'kept', note: `matched ${q.joinOn}` });
          }
        }
        if (!matched) {
          const fallback = { ...lRow, ...nullRight };
          if (q.joinType === 'LEFT') {
            joinedRows.push(fallback);
            traceRows.push({ data: cleanDisplayRow(fallback), status: 'kept', note: 'LEFT JOIN preserved (no match)' });
          } else {
            traceRows.push({ data: cleanDisplayRow(lRow), status: 'dropped', note: `no ${q.joinTable} match` });
          }
        }
      }
      steps.push({
        phase: 'JOIN',
        clause: `${q.joinType} JOIN ${q.joinTable} ON ${q.joinOn}`,
        summary: `Produced ${joinedRows.length} joined rows (${traceRows.length - joinedRows.length} dropped).`,
        kept: joinedRows.length,
        dropped: traceRows.length - joinedRows.length,
        rows: traceRows,
      });
      rows = joinedRows;
    }

    // 3. WHERE
    if (q.where) {
      const next = [];
      const traceRows = [];
      for (const r of rows) {
        if (evalCondition(r, q.where)) {
          next.push(r);
          traceRows.push({ data: cleanDisplayRow(r), status: 'kept', note: 'passed WHERE' });
        } else {
          traceRows.push({ data: cleanDisplayRow(r), status: 'dropped', note: `failed: ${q.where}` });
        }
      }
      steps.push({
        phase: 'WHERE',
        clause: `WHERE ${q.where}`,
        summary: `${next.length} of ${rows.length} rows survived filter.`,
        kept: next.length,
        dropped: rows.length - next.length,
        rows: traceRows,
      });
      rows = next;
    }

    // 4. GROUP BY / Aggregates
    const selectItems = q.select.map(parseSelectItem);
    const hasAgg = selectItems.some((it) => /\b(COUNT|SUM|AVG|MIN|MAX)\s*\(/i.test(it.expr));
    let groups = null;
    if (q.groupBy || hasAgg) {
      const buckets = new Map();
      if (q.groupBy) {
        for (const r of rows) {
          const keyVals = q.groupBy.map((g) => getVal(r, g));
          const key = JSON.stringify(keyVals);
          if (!buckets.has(key)) buckets.set(key, { keyCols: q.groupBy, keyVals, rows: [] });
          buckets.get(key).rows.push(r);
        }
      } else {
        buckets.set('__all__', { keyCols: [], keyVals: [], rows });
      }
      groups = Array.from(buckets.values());
      const preview = groups.map((g) => {
        const obj = {};
        g.keyCols.forEach((c, i) => { obj[c] = g.keyVals[i]; });
        obj._group_size = g.rows.length;
        return { data: obj, status: 'kept', note: `bucket of ${g.rows.length} row(s)` };
      });
      steps.push({
        phase: 'GROUP BY',
        clause: q.groupBy ? `GROUP BY ${q.groupBy.join(', ')}` : 'Implicit single aggregate group',
        summary: `Collapsed ${rows.length} rows into ${groups.length} group(s).`,
        kept: groups.length,
        dropped: 0,
        rows: preview,
      });
    }

    // 5. HAVING
    if (q.having && groups) {
      const nextGroups = [];
      const traceRows = [];
      for (const g of groups) {
        const evalObj = {};
        g.keyCols.forEach((c, i) => { evalObj[c] = g.keyVals[i]; });
        // Resolve aggregates inside HAVING
        const resolvedCond = q.having.replace(/(COUNT|SUM|AVG|MIN|MAX)\s*\(\s*(\*|[^)]+?)\s*\)/gi, (match) => {
          const val = evalAgg(g.rows, match);
          evalObj[match] = val;
          return String(val ?? 'NULL');
        });
        const passed = evalCondition(evalObj, resolvedCond);
        const display = { ...evalObj, _group_size: g.rows.length };
        if (passed) {
          nextGroups.push(g);
          traceRows.push({ data: display, status: 'kept', note: 'passed HAVING' });
        } else {
          traceRows.push({ data: display, status: 'dropped', note: `failed: ${q.having}` });
        }
      }
      steps.push({
        phase: 'HAVING',
        clause: `HAVING ${q.having}`,
        summary: `${nextGroups.length} of ${groups.length} groups survived HAVING.`,
        kept: nextGroups.length,
        dropped: groups.length - nextGroups.length,
        rows: traceRows,
      });
      groups = nextGroups;
    }

    // 6. SELECT projection
    let projected = [];
    if (groups) {
      projected = groups.map((g) => {
        const out = {};
        for (const it of selectItems) {
          out[it.alias] = evalAgg(g.rows, it.expr);
        }
        return out;
      });
    } else if (selectItems.length === 1 && selectItems[0].expr === '*') {
      projected = rows.map(cleanDisplayRow);
    } else {
      projected = rows.map((r) => {
        const out = {};
        for (const it of selectItems) {
          out[it.alias] = getVal(r, it.expr);
        }
        return out;
      });
    }

    if (q.distinct) {
      const seen = new Set();
      const dedup = [];
      const traceRows = [];
      for (const p of projected) {
        const k = JSON.stringify(p);
        if (seen.has(k)) {
          traceRows.push({ data: p, status: 'dropped', note: 'duplicate removed by DISTINCT' });
        } else {
          seen.add(k);
          dedup.push(p);
          traceRows.push({ data: p, status: 'kept', note: 'unique projection' });
        }
      }
      steps.push({
        phase: 'SELECT DISTINCT',
        clause: `SELECT DISTINCT ${q.select.join(', ')}`,
        summary: `Projected columns and removed ${projected.length - dedup.length} duplicate(s).`,
        kept: dedup.length,
        dropped: projected.length - dedup.length,
        rows: traceRows,
      });
      projected = dedup;
    } else {
      steps.push({
        phase: 'SELECT',
        clause: `SELECT ${q.select.join(', ')}`,
        summary: `Projected ${projected.length} row(s) with ${Object.keys(projected[0] || {}).length} column(s).`,
        kept: projected.length,
        dropped: 0,
        rows: projected.map((p) => ({ data: p, status: 'kept', note: 'projected output' })),
      });
    }

    // 7. ORDER BY
    if (q.orderBy) {
      const specs = q.orderBy.map((part) => {
        const m = part.match(/^(.+?)(?:\s+(ASC|DESC))?$/i);
        return { expr: m[1].trim(), dir: (m[2] || 'ASC').toUpperCase() === 'DESC' ? -1 : 1 };
      });
      projected = [...projected].sort((a, b) => {
        for (const s of specs) {
          const av = getVal(a, s.expr);
          const bv = getVal(b, s.expr);
          if (av == bv) continue;
          if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * s.dir;
          return String(av ?? '').localeCompare(String(bv ?? '')) * s.dir;
        }
        return 0;
      });
      steps.push({
        phase: 'ORDER BY',
        clause: `ORDER BY ${q.orderBy.join(', ')}`,
        summary: `Sorted ${projected.length} row(s).`,
        kept: projected.length,
        dropped: 0,
        rows: projected.map((p) => ({ data: p, status: 'kept', note: 'sorted position' })),
      });
    }

    // 8. LIMIT
    if (q.limit !== null) {
      const traceRows = projected.map((p, idx) => ({
        data: p,
        status: idx < q.limit ? 'kept' : 'dropped',
        note: idx < q.limit ? `within LIMIT ${q.limit}` : `trimmed by LIMIT ${q.limit}`,
      }));
      const kept = projected.slice(0, q.limit);
      steps.push({
        phase: 'LIMIT',
        clause: `LIMIT ${q.limit}`,
        summary: `Returned top ${kept.length} row(s) (${projected.length - kept.length} trimmed).`,
        kept: kept.length,
        dropped: projected.length - kept.length,
        rows: traceRows,
      });
      projected = kept;
    }

    return { steps, result: projected };
  }

  return { SAMPLE_DB, parseQuery, executeWithTrace };
});
