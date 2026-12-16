import { describe, expect, it } from 'vitest';
import { loadColumns } from '../src/lib/load-columns.js';

describe('opening-times table', () => {
  it('splits an old detail line into cells', () => {
    expect(loadColumns('wait 41.0 · engine code 15.3 · engine setup 0.0 · settings 0.0 · sheets built 0.2 · display 0.1 · tints: 0 cells in 0 rectangles, drawn in 0 ms')).toEqual(['', '', '41.0', '15.3', '0.0', '0.0', '0.2', '0.1', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '0', '0', '0']);
  });
  it('splits a new detail line with view, tints and API timing', () => {
    expect(loadColumns('wait 2.1 · engine code 0.1 · engine setup 0.0 · settings 0.0 · sheets built 0.1 · display 0.0 · data 312 KB · api: 3 calls over 1.2 s; slowest /api/admin/x/:id/document 0.9 s (server 0.6 s) · page code ready at 1.4 s · cells 4200 · Admin view, tints ON · editor started 2.1 s · grid painted 7.9 s · ready 8.4 s · row fit 5 passes, 6.2 s (longest 3.1 s) · fit parts: auto 4.0 s, merged 0.5 s, tighten 1.2 s, rows fitted 281 of 1000 · compact: 40 changes, read 0.2 s, set 0.9 s, rows shortened 200 · tints: 227 cells in 49 rectangles, drawn in 5 ms'))
      .toEqual(['Admin', 'ON', '2.1', '0.1', '0.0', '0.0', '0.1', '0.0', '2.1', '7.9', '8.4', '5', '6.2', '3.1', '4.0', '0.5', '1.2', '40', '0.2', '0.9', '200', '281', '1000', '312', '4200', '3', '1.2', '/api/admin/x/:id/document 0.9 s', '0.6', '1.4', '227', '49', '5']);
  });
});
