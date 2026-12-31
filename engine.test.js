const test = require('node:test');
const assert = require('node:assert/strict');
const { executeWithTrace } = require('./engine.js');

test('traces JOIN, WHERE, GROUP BY, HAVING, ORDER BY, LIMIT', () => {
  const sql = `
    SELECT u.city, COUNT(*) AS order_count, SUM(o.amount) AS revenue
    FROM users u
    INNER JOIN orders o ON u.id = o.user_id
    WHERE o.status = 'paid'
    GROUP BY u.city
    HAVING SUM(o.amount) >= 500
    ORDER BY revenue DESC
    LIMIT 2
  `;
  const { steps, result } = executeWithTrace(sql);
  const phases = steps.map((s) => s.phase);
  assert.deepEqual(phases, ['FROM', 'JOIN', 'WHERE', 'GROUP BY', 'HAVING', 'SELECT', 'ORDER BY', 'LIMIT']);
  assert.equal(result.length, 2);
  assert.equal(result[0]['u.city'], 'Bengaluru');
  assert.equal(result[0].revenue, 2130);
});

test('handles LEFT JOIN preserving unmatched users', () => {
  const sql = 'SELECT u.name, o.amount FROM users u LEFT JOIN orders o ON u.id = o.user_id WHERE u.city = \'Bengaluru\'';
  const { result } = executeWithTrace(sql);
  assert.ok(result.some((r) => r['u.name'] === 'Neha' && r['o.amount'] == null));
});

test('handles DISTINCT deduplication', () => {
  const { steps, result } = executeWithTrace('SELECT DISTINCT city FROM users ORDER BY city ASC');
  assert.equal(result.length, 3);
  const sel = steps.find((s) => s.phase === 'SELECT DISTINCT');
  assert.ok(sel.dropped > 0);
});
