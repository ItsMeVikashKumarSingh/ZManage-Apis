import { describe, it, expect, vi, beforeEach } from 'vitest';

const tableHandlers: Record<string, any> = {};

function makeChain(table: string) {
    const state: any = { table };
    const chain: any = {
        schema: () => chain,
        from: (t: string) => {
            state.table = t;
            return chain;
        },
        select: () => chain,
        update: (payload: any) => {
            state.updatePayload = payload;
            return chain;
        },
        eq: () => chain,
        in: () => chain,
        limit: () => chain,
        maybeSingle: async () => tableHandlers[state.table]?.maybeSingle?.(state) ?? { data: null, error: null },
        single: async () => tableHandlers[state.table]?.single?.(state) ?? { data: { id: '1', ...state.updatePayload }, error: null },
    };
    return chain;
}

vi.mock('../src/config/supabase', () => ({
    supabase: {
        schema: () => makeChain(''),
    },
}));

vi.mock('../src/utils/auditLogger', () => ({
    logAuditEvent: vi.fn(),
}));

import { updateAsset, checkoutAsset, checkinAsset } from '../src/controllers/assetsController';
import { settlePayout } from '../src/controllers/payoutsController';
import { updateAllocationStatus, updateShiftAttendance } from '../src/controllers/allocationsController';

function mockReply() {
    const r: any = {
        statusCode: 200,
        body: null,
        code(c: number) {
            this.statusCode = c;
            return this;
        },
        send(b: any) {
            this.body = b;
            return this;
        },
    };
    return r;
}

function mockRequest(params: any = {}, body: any = {}) {
    return {
        tenantContext: { projectId: 'proj-1', clientId: 'client-1' },
        params,
        body,
    } as any;
}

describe('ZManage-APIs State Transition Guards', () => {
    beforeEach(() => {
        for (const k of Object.keys(tableHandlers)) delete tableHandlers[k];
    });

    it('blocks updateAsset status override when an active asset_lock exists (409)', async () => {
        tableHandlers.assets = {
            maybeSingle: async () => ({ data: { id: 'a1', status: 'available', condition: 'excellent' }, error: null }),
        };
        tableHandlers.asset_locks = {
            maybeSingle: async () => ({ data: { id: 'l1', status: 'locked' }, error: null }),
        };

        const reply = mockReply();
        await updateAsset(mockRequest({ id: 'a1' }, { status: 'maintenance' }), reply);
        expect(reply.statusCode).toBe(409);
    });

    it('blocks checkoutAsset when asset is not available (409)', async () => {
        tableHandlers.assets = {
            maybeSingle: async () => ({ data: { id: 'a1', status: 'maintenance' }, error: null }),
        };

        const reply = mockReply();
        await checkoutAsset(mockRequest({ id: 'a1' }, {}), reply);
        expect(reply.statusCode).toBe(409);
    });

    it('blocks checkinAsset when asset is not on_shoot (409)', async () => {
        tableHandlers.assets = {
            maybeSingle: async () => ({ data: { id: 'a1', status: 'available' }, error: null }),
        };

        const reply = mockReply();
        await checkinAsset(mockRequest({ id: 'a1' }, { condition: 'excellent' }), reply);
        expect(reply.statusCode).toBe(409);
    });

    it('blocks settlePayout when payout is already paid or cancelled (409)', async () => {
        tableHandlers.worker_payouts = {
            maybeSingle: async () => ({ data: { id: 'p1', payout_status: 'paid' }, error: null }),
        };

        const reply = mockReply();
        await settlePayout(mockRequest({ id: 'p1' }, { payment_mode: 'upi', reference_number: 'UTR123' }), reply);
        expect(reply.statusCode).toBe(409);
    });

    it('enforces allocation status transition table (allows confirmed -> in_progress, blocks completed -> confirmed)', async () => {
        tableHandlers.allocations = {
            maybeSingle: async () => ({ data: { id: 'al1', status: 'confirmed' }, error: null }),
            single: async (s: any) => ({ data: { id: 'al1', ...s.updatePayload }, error: null }),
        };

        const okReply = mockReply();
        await updateAllocationStatus(mockRequest({ id: 'al1' }, { status: 'in_progress' }), okReply);
        expect(okReply.statusCode).toBe(200);

        tableHandlers.allocations.maybeSingle = async () => ({ data: { id: 'al1', status: 'completed' }, error: null });
        const badReply = mockReply();
        await updateAllocationStatus(mockRequest({ id: 'al1' }, { status: 'confirmed' }), badReply);
        expect(badReply.statusCode).toBe(409);
    });

    it('enforces shift attendance transitions (allows scheduled -> checked_in, blocks no_show -> checked_in)', async () => {
        tableHandlers.worker_shifts = {
            maybeSingle: async () => ({ data: { id: 's1', attendance_status: 'scheduled' }, error: null }),
            single: async (s: any) => ({ data: { id: 's1', ...s.updatePayload }, error: null }),
        };

        const okReply = mockReply();
        await updateShiftAttendance(mockRequest({ id: 'al1', shiftId: 's1' }, { attendance_status: 'checked_in' }), okReply);
        expect(okReply.statusCode).toBe(200);

        tableHandlers.worker_shifts.maybeSingle = async () => ({ data: { id: 's1', attendance_status: 'no_show' }, error: null });
        const badReply = mockReply();
        await updateShiftAttendance(mockRequest({ id: 'al1', shiftId: 's1' }, { attendance_status: 'checked_in' }), badReply);
        expect(badReply.statusCode).toBe(409);
    });
});
