import { readCosts, readCostBaseline, rememberCostBaseline } from './costs.js';
import { trustLine } from './reconcile.js';
// Contribution margin by day for a store, in the shape the Starstead AI app reads
// (cosmic-ai-desktop/docs/margin-contract.md, readMargin in src/shared/margin.ts):
//   cm1 = revenue - cogs, cm2 = cm1 - shipping - handling - payment_fees, cm3 = cm2 - ad_spend
// Revenue is Shopify net revenue (fact_orders_daily.net_revenue) in the store currency. The cost
// inputs are the owner's costs.json. One fixed SQL reads the daily facts; the arithmetic is below.
export const MARGIN_SQL = `SELECT o.date::text AS day, o.orders, o.net_revenue AS revenue,
  c.cogs_known, c.orders_without_cost, c.tax, c.lines, c.lines_with_cost,
  (SELECT coalesce(sum(spend), 0) FROM fact_meta_ads_daily m WHERE m.date = o.date) AS meta_spend
FROM fact_orders_daily o LEFT JOIN fact_cogs_daily c ON c.date = o.date
WHERE o.date >= $1 ORDER BY o.date`;
export const MARGIN_SKU_SQL = `SELECT date::text AS day, sku, units, revenue FROM fact_cogs_sku_daily WHERE date >= $1`;
const c2 = (n) => Math.round(n * 100) / 100;
const n = (v) => (v === null || v === undefined ? 0 : Number(v));
const fmt = (x, ccy) => `${x.toFixed(2)} ${ccy}`;
function zeroCostReason(kind, baseline, current) {
    if (baseline > 0 && current === 0)
        return `${kind} reads 0.00 after a normally non-zero cost of ${baseline.toFixed(2)}`;
    return null;
}
export async function computeMargin(db, since, days) {
    const costs = readCosts();
    const trust = await trustLine(db);
    if (!costs) {
        return { metric: 'contribution_margin', days, status: 'no_costs', detail: 'No costs are set for this store. Set them in the app under Settings, Costs, or with cosmic costs set.', trust, costs: null };
    }
    const rows = await db.query(MARGIN_SQL, [since]);
    const skuRows = costs.cogs.mode === 'per_product' ? await db.query(MARGIN_SKU_SQL, [since]) : [];
    const metaCcy = (await db.query(`SELECT DISTINCT upper(currency) AS c FROM fact_meta_ads_daily WHERE date >= $1`, [since])).map((r) => String(r.c));
    const metaSynced = (await db.query(`SELECT 1 FROM fact_meta_ads_daily LIMIT 1`)).length > 0;
    const costSynced = rows.some((r) => r.lines !== null && r.lines !== undefined);
    const priorSpend = n((await db.query(`SELECT coalesce(max(spend), 0) AS n FROM fact_meta_ads_daily WHERE date < $1`, [since]))[0]?.n);
    const windowSpend = n((await db.query(`SELECT coalesce(sum(spend), 0) AS n FROM fact_meta_ads_daily WHERE date >= $1`, [since]))[0]?.n);
    rememberCostBaseline(costs, Math.max(priorSpend, windowSpend));
    const baseline = readCostBaseline();
    const included = [];
    const missing = [];
    const unit = new Map(costs.cogs.mode === 'per_product' ? costs.cogs.items.map((i) => [i.sku, i.unit_cost]) : []);
    let unlistedSkus = 0;
    const skuCost = new Map();
    for (const s of skuRows) {
        const cost = unit.get(String(s.sku));
        const fb = costs.cogs.mode === 'per_product' ? costs.cogs.fallback_percent : null;
        const v = cost !== undefined ? cost * n(s.units) : fb !== null ? (n(s.revenue) * fb) / 100 : 0;
        if (cost === undefined)
            unlistedSkus++;
        skuCost.set(String(s.day), (skuCost.get(String(s.day)) ?? 0) + v);
    }
    if (costs.cogs.mode === 'shopify') {
        if (costSynced)
            included.push('Cost of goods from Shopify product costs');
        else
            missing.push('Cost of goods: Shopify product costs not synced yet (cosmic costs sync)');
    }
    else if (costs.cogs.mode === 'percent')
        included.push(`Cost of goods at ${costs.cogs.percent}% of revenue`);
    else {
        if (skuRows.length)
            included.push(`Cost of goods from your cost per product (${costs.cogs.items.length} SKUs)`);
        else
            missing.push('Cost of goods: sales by SKU not synced yet (cosmic costs sync)');
        if (unlistedSkus && costs.cogs.fallback_percent === null)
            missing.push('Cost of goods for SKUs not on your list');
        else if (unlistedSkus)
            included.push(`SKUs not on your list at ${costs.cogs.fallback_percent}% of their revenue`);
    }
    if (costs.shipping.mode === 'per_order')
        included.push(`Shipping at ${fmt(costs.shipping.amount, costs.currency)} per order`);
    else if (costs.shipping.mode === 'percent')
        included.push(`Shipping at ${costs.shipping.percent}% of revenue`);
    else
        missing.push('Shipping');
    if (costs.handling.mode === 'per_order')
        included.push(`Handling at ${fmt(costs.handling.amount, costs.currency)} per order`);
    else if (baseline.handling_amount > 0)
        missing.push('Handling');
    if (costs.payment_fees.percent || costs.payment_fees.per_order)
        included.push(`Payment fees at ${costs.payment_fees.percent}% plus ${fmt(costs.payment_fees.per_order, costs.currency)} per order`);
    else
        missing.push('Payment fees');
    // Ad spend in another currency than the store's is not converted: it is left out and named.
    const wantsMeta = costs.ad_spend.sources.includes('meta');
    const metaOther = metaCcy.filter((c) => c !== costs.currency);
    const countMeta = wantsMeta && metaSynced && !metaOther.length;
    if (!wantsMeta)
        missing.push('Ad spend: no ad source chosen');
    else if (!metaSynced)
        missing.push('Meta Ads spend: not synced');
    else if (metaOther.length)
        missing.push(`Meta Ads spend: the ad account is in ${metaOther.join(', ')}, not ${costs.currency}, and is not converted yet`);
    else
        included.push('Meta Ads spend');
    // 0.17.1: only Meta spend is subtracted so far. Name every other ad platform with spend in the
    // window, so a margin is never shown as complete while it leaves their spend out.
    const OTHER_ADS = [['Google Ads', 'fact_google_ads_campaign_daily'], ['Microsoft Advertising', 'fact_microsoft_ads_daily'], ['LinkedIn Ads', 'fact_linkedin_ads_daily'], ['Reddit Ads', 'fact_reddit_ads_daily'], ['Snapchat Ads', 'fact_snapchat_ads_daily'], ['TikTok Ads', 'fact_tiktok_ads_daily'], ['Pinterest Ads', 'fact_pinterest_ads_daily']];
    for (const [label, table] of OTHER_ADS) {
        const hit = await db.query(`SELECT 1 FROM ${table} WHERE date >= $1 LIMIT 1`, [since]).catch(() => []);
        if (hit.length)
            missing.push(`${label} spend: synced but not subtracted yet, so this margin is too high by that spend`);
    }
    let withoutCost = 0;
    let tax = 0;
    let priorDaySpend = priorSpend;
    const out = rows.map((r) => {
        const revenue = c2(n(r.revenue));
        const orders = n(r.orders);
        tax += n(r.tax);
        if (costs.cogs.mode === 'shopify')
            withoutCost += n(r.orders_without_cost);
        const cogs = c2(costs.cogs.mode === 'shopify' ? n(r.cogs_known) : costs.cogs.mode === 'percent' ? (revenue * costs.cogs.percent) / 100 : (skuCost.get(String(r.day)) ?? 0));
        const shipping = c2(costs.shipping.mode === 'per_order' ? orders * costs.shipping.amount : costs.shipping.mode === 'percent' ? (revenue * costs.shipping.percent) / 100 : 0);
        const handling = c2(costs.handling.mode === 'per_order' ? orders * costs.handling.amount : 0);
        const payment_fees = c2((revenue * costs.payment_fees.percent) / 100 + orders * costs.payment_fees.per_order);
        const ad_spend = c2(countMeta ? n(r.meta_spend) : 0);
        const cm1 = c2(revenue - cogs);
        const cm2 = c2(cm1 - shipping - handling - payment_fees);
        const reasons = [];
        if (orders > 0 || revenue > 0) {
            const ship = zeroCostReason('shipping cost', Math.max(baseline.shipping_amount, costs.shipping.mode === 'per_order' ? costs.shipping.amount : 0), shipping);
            if (ship)
                reasons.push(ship);
            else if ((baseline.shipping_amount > 0 || baseline.shipping_percent > 0) && shipping === 0)
                reasons.push('shipping cost reads 0.00 when a normally non-zero shipping cost was set');
            const hand = zeroCostReason('handling fee', Math.max(baseline.handling_amount, costs.handling.mode === 'per_order' ? costs.handling.amount : 0), handling);
            if (hand)
                reasons.push(hand);
            else if (baseline.handling_amount > 0 && handling === 0)
                reasons.push('handling fee reads 0.00 on orders that normally carry one');
            if ((baseline.payment_fee_percent > 0 || baseline.payment_fee_per_order > 0) && payment_fees === 0)
                reasons.push('payment fees read 0.00 after a normally non-zero fee');
            if ((baseline.ad_spend_meta || wantsMeta) && ad_spend === 0 && (baseline.ad_spend_seen > 0 || priorDaySpend > 0)) {
                reasons.push('ad spend reads 0.00 after a normally non-zero ad spend');
            }
            if (wantsMeta && !metaSynced)
                reasons.push('ad spend is missing where Meta Ads spend is required');
            if (wantsMeta && metaOther.length)
                reasons.push(`ad spend is missing: the ad account is in ${metaOther.join(', ')}, not ${costs.currency}`);
        }
        if (ad_spend > 0)
            priorDaySpend = Math.max(priorDaySpend, ad_spend);
        const held_reason = reasons.length ? reasons.join('. ') : null;
        return {
            day: String(r.day), revenue, cogs, shipping, handling, payment_fees, ad_spend, cm1, cm2,
            cm3: held_reason ? null : c2(cm2 - ad_spend),
            status: held_reason ? 'held' : 'ok',
            held_reason,
        };
    });
    const sum = (k) => c2(out.reduce((a, r) => a + r[k], 0));
    const heldRows = out.filter((r) => r.status === 'held');
    const windowReasons = [];
    const orders = rows.reduce((a, r) => a + n(r.orders), 0);
    if (orders > 0) {
        if ((baseline.shipping_amount > 0 || baseline.shipping_percent > 0) && sum('shipping') === 0)
            windowReasons.push('shipping cost reads 0.00 when a normally non-zero shipping cost was set');
        if (baseline.handling_amount > 0 && sum('handling') === 0)
            windowReasons.push('handling fee reads 0.00 on orders that normally carry one');
        if ((baseline.payment_fee_percent > 0 || baseline.payment_fee_per_order > 0) && sum('payment_fees') === 0)
            windowReasons.push('payment fees read 0.00 after a normally non-zero fee');
        if ((baseline.ad_spend_meta || wantsMeta) && sum('ad_spend') === 0 && baseline.ad_spend_seen > 0)
            windowReasons.push('ad spend reads 0.00 after a normally non-zero ad spend');
        if (wantsMeta && !metaSynced)
            windowReasons.push('ad spend is missing where Meta Ads spend is required');
    }
    const held_reason = heldRows[0]?.held_reason ?? (windowReasons.length ? windowReasons.join('. ') : null);
    const held = Boolean(held_reason);
    const cm3 = held ? null : c2(sum('cm2') - sum('ad_spend'));
    const total = { revenue: sum('revenue'), cogs: sum('cogs'), shipping: sum('shipping'), handling: sum('handling'), payment_fees: sum('payment_fees'), ad_spend: sum('ad_spend'), cm1: sum('cm1'), cm2: sum('cm2'), cm3 };
    const lines = rows.reduce((a, r) => a + n(r.lines), 0);
    const costed = rows.reduce((a, r) => a + n(r.lines_with_cost), 0);
    const notes = [
        'Revenue is Shopify net revenue: after discounts, edits and refunds, with sales tax and shipping charged to the customer still inside it.',
        ...(tax ? [`Sales tax inside revenue in this window: ${fmt(c2(tax), costs.currency)}.`] : []),
        'Refunds lower revenue. The cost of a return (shipping it back, goods written off) is not counted.',
        ...(withoutCost ? [`${withoutCost} orders have products with no cost in Shopify, so cost of goods is low by that much.`] : []),
        ...(held_reason ? [`Contribution margin is held: ${held_reason}.`] : []),
    ];
    const status = !out.length ? 'no_data' : held ? 'held' : 'ok';
    return {
        metric: 'contribution_margin', days, status, detail: !out.length ? 'No Shopify orders in this window.' : held_reason ?? '',
        held_reason, currency: costs.currency, total, rows: out.slice(-731), included: included.slice(0, 12), missing: missing.slice(0, 12), orders_without_cost: withoutCost,
        coverage: lines ? c2((costed / lines) * 100) : null, notes, trust, costs: costs,
    };
}
