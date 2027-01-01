import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DeliveryTable, type Delivery } from '../../src/client/App';

function deliveries(count: number): Delivery[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `delivery-${index + 1}`,
    app_id: 'app_quranku',
    app_name: 'QuranKu',
    payment_id: `payment-${index + 1}`,
    event_id: index % 2 === 0 ? `event-${index + 1}` : null,
    target_url: 'https://quranku.example.test/api/payment-webhook',
    status: index === 0 ? 'DEAD' : 'PENDING',
    attempt_count: index === 0 ? 10 : 1,
    max_attempts: 10,
    next_attempt_at: '2026-12-09T12:34:00.000Z',
    last_http_status: index === 0 ? 500 : null,
    latency_ms: index === 0 ? 820 : null,
    last_error: index === 0 ? 'Endpoint menjawab HTTP 500.' : null,
    created_at: '2026-12-09T12:00:00.000Z',
    updated_at: '2026-12-09T12:34:00.000Z',
    delivered_at: null,
  }));
}

describe('outbound webhook monitor layout', () => {
  it('keeps the desktop table and mobile cards while paginating long delivery lists', () => {
    const markup = renderToStaticMarkup(
      <DeliveryTable rows={deliveries(11)} onReplay={() => {}} replayingId="" onCopy={() => {}} copied="" />,
    );

    expect(markup).toContain('delivery-table-desktop');
    expect(markup).toContain('delivery-mobile-list');
    expect(markup).toContain('Cari aplikasi, ID, URL, atau error');
    expect(markup).toContain('Navigasi halaman pengiriman');
    expect(markup.match(/class="delivery-card delivery-card--/g)).toHaveLength(10);
    expect(markup).toContain('HTTP 500');
    expect(markup).not.toContain('delivery-11');
  });

  it('keeps the overview preview compact without search or pager controls', () => {
    const markup = renderToStaticMarkup(
      <DeliveryTable rows={deliveries(6)} onReplay={() => {}} replayingId="" onCopy={() => {}} copied="" compact />,
    );

    expect(markup).toContain('delivery-mobile-list');
    expect(markup).not.toContain('delivery-list-toolbar');
    expect(markup).not.toContain('delivery-pagination');
    expect(markup.match(/class="delivery-card delivery-card--/g)).toHaveLength(6);
  });
});
