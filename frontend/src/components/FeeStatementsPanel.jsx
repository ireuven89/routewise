import { useCallback, useEffect, useState } from 'react';
import { format } from 'date-fns';
import { paymentsAPI } from '../api/client';
import { useLanguage } from '../context/LanguageContext';
import { formatAgorot } from '../utils/money';

const BRAND = '#1e3a5f';

// "2026-11" -> "11/2026"
export const formatMonth = (month) => {
    const [y, m] = String(month || '').split('-');
    return y && m ? `${m}/${y}` : month || '';
};

export const StatementStatus = ({ status }) => {
    const { t } = useLanguage();
    const cls = status === 'paid' ? 'bg-green-50 text-green-700' : 'bg-amber-50 text-amber-700';
    return (
        <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>
            {t(`payments.fees.statusNames.${status}`)}
        </span>
    );
};

// The billed payments and refund credits of one statement.
export const StatementLines = ({ statement }) => {
    const { t, language } = useLanguage();
    const money = (a) => formatAgorot(a, language);
    return (
        <table className="w-full text-xs" data-testid={`statement-lines-${statement.id}`}>
            <tbody className="divide-y divide-gray-100">
                {(statement.lines || []).map((l) => (
                    <tr key={l.id}>
                        <td className="py-1.5 pe-3 text-gray-500">
                            {l.kind === 'credit' ? t('payments.fees.lineCredit') : t('payments.fees.lineCharge')}
                        </td>
                        <td className="py-1.5 pe-3">
                            <span className="text-gray-900">{l.job_title}</span>
                            {l.customer_name && <span className="text-gray-600"> · {l.customer_name}</span>}
                        </td>
                        <td className="py-1.5 pe-3 text-gray-500">
                            {l.occurred_at ? format(new Date(l.occurred_at), 'dd/MM/yyyy') : ''}
                            {l.method && ` · ${t(`payments.methods.${l.method}`)}`}
                        </td>
                        <td className="py-1.5 pe-3 text-end">{money(l.amount_agorot)}</td>
                        <td className={`py-1.5 text-end font-medium ${l.fee_agorot < 0 ? 'text-green-700' : ''}`}>
                            {money(l.fee_agorot)}
                        </td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
};

// An organization's RouteWise fees: what is due, what is not billed yet, and the monthly
// statements for payments it collected itself.
const FeeStatementsPanel = () => {
    const { t, language } = useLanguage();
    const [fees, setFees] = useState(null);
    const [error, setError] = useState('');
    const [open, setOpen] = useState({}); // statement id -> statement with lines
    const [paying, setPaying] = useState(null); // statement id whose payment page is opening
    // The payment provider sends the payer back to /payments?fee_checkout=returned.
    const [returned] = useState(
        () => new URLSearchParams(window.location.search).get('fee_checkout') === 'returned'
    );

    const money = (a) => formatAgorot(a, language);

    const load = useCallback(async () => {
        try {
            const res = await paymentsAPI.getFees();
            setFees(res.data);
            setError('');
        } catch (err) {
            console.error('Failed to load fees:', err);
            setError(t('payments.fees.loadFailed'));
        }
    }, [t]);

    useEffect(() => { load(); }, [load]);

    // "Pay now": open the payment provider's page (card or Bit) for an open statement.
    const payNow = async (id) => {
        setPaying(id);
        setError('');
        try {
            const res = await paymentsAPI.startFeeCheckout(id);
            const url = res.data && res.data.checkout_url;
            if (!url) throw new Error('no checkout url');
            window.location.assign(url);
        } catch (err) {
            console.error('Failed to start fee checkout:', err);
            const status = err.response && err.response.status;
            if (status === 409) {
                // Reload first: a successful load clears the error.
                await load();
                setError(t('payments.fees.alreadyPaid'));
            } else if (status === 503) {
                setError(t('payments.fees.payUnavailable'));
            } else {
                setError(t('payments.fees.payFailed'));
            }
            setPaying(null);
        }
    };

    const toggle = async (id) => {
        if (open[id]) {
            setOpen(({ [id]: _, ...rest }) => rest);
            return;
        }
        try {
            const res = await paymentsAPI.getFeeStatement(id);
            setOpen((o) => ({ ...o, [id]: res.data }));
        } catch (err) {
            console.error('Failed to load statement:', err);
            setError(t('payments.fees.loadFailed'));
        }
    };

    if (error && !fees) return <p className="mb-8 text-sm text-red-600">{error}</p>;
    if (!fees) return null;

    const statements = fees.statements || [];

    return (
        <section className="mb-8 bg-white rounded-2xl shadow-sm border border-gray-100 p-5" data-testid="fees-panel">
            <h2 className="text-lg font-semibold" style={{ color: BRAND }}>{t('payments.fees.title')}</h2>
            <p className="text-sm text-gray-500 mt-1">{t('payments.fees.subtitle')}</p>

            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div data-testid="fees-open">
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{t('payments.fees.open')}</p>
                    <p className="mt-1 text-xl font-bold" style={{ color: BRAND }}>{money(fees.open_fee_agorot)}</p>
                </div>
                <div data-testid="fees-unbilled">
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{t('payments.fees.unbilled')}</p>
                    <p className="mt-1 text-xl font-bold text-gray-700">{money(fees.unbilled_fee_agorot)}</p>
                    <p className="text-xs text-gray-600">{t('payments.fees.unbilledHint')}</p>
                </div>
            </div>

            {returned && (
                <div className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-green-50 p-3 text-sm text-green-800" data-testid="fees-returned">
                    <p>{t('payments.fees.returned')}</p>
                    <button onClick={load} className="shrink-0 text-xs font-medium text-green-900 hover:opacity-70">
                        {t('payments.fees.refresh')}
                    </button>
                </div>
            )}

            {fees.online_payment && fees.open_fee_agorot > 0 && (
                <p className="mt-4 text-sm text-gray-600" data-testid="fees-pay-hint">{t('payments.fees.payNowHint')}</p>
            )}

            {fees.payment_instructions && fees.open_fee_agorot > 0 && (
                <div className="mt-4 rounded-xl bg-blue-50 p-3 text-sm text-blue-900" data-testid="fees-instructions">
                    <p className="font-medium">{t('payments.fees.howToPay')}</p>
                    <p className="whitespace-pre-line mt-1">{fees.payment_instructions}</p>
                </div>
            )}

            {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

            {statements.length === 0 ? (
                <p className="mt-4 text-sm text-gray-600">{t('payments.fees.noStatements')}</p>
            ) : (
                <div className="mt-4 -mx-5 px-5 overflow-x-auto">
                <table className="w-full min-w-[28rem] text-sm">
                    <thead className="text-xs text-gray-500 uppercase">
                        <tr>
                            <th className="py-2 text-start">{t('payments.fees.month')}</th>
                            <th className="py-2 text-end">{t('payments.fees.collected')}</th>
                            <th className="py-2 text-end">{t('payments.fees.fee')}</th>
                            <th className="py-2 text-start ps-4">{t('payments.fees.status')}</th>
                            <th className="py-2" />
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                        {statements.map((s) => (
                            <FeeRow
                                key={s.id}
                                s={s}
                                money={money}
                                detail={open[s.id]}
                                onToggle={() => toggle(s.id)}
                                canPay={!!fees.online_payment && s.status === 'open'}
                                paying={paying === s.id}
                                payDisabled={paying !== null}
                                onPay={() => payNow(s.id)}
                            />
                        ))}
                    </tbody>
                </table>
                </div>
            )}
        </section>
    );
};

const FeeRow = ({ s, money, detail, onToggle, canPay, paying, payDisabled, onPay }) => {
    const { t } = useLanguage();
    return (
        <>
            <tr data-testid={`statement-row-${s.id}`}>
                <td className="py-2 font-medium text-gray-900">{formatMonth(s.month)}</td>
                <td className="py-2 text-end text-gray-500">{money(s.collected_agorot)}</td>
                <td className="py-2 text-end font-semibold">{money(s.fee_agorot)}</td>
                <td className="py-2 ps-4"><StatementStatus status={s.status} /></td>
                <td className="py-2 text-end whitespace-nowrap">
                    {canPay && (
                        <button
                            onClick={onPay}
                            disabled={payDisabled}
                            data-testid={`pay-now-${s.id}`}
                            className="me-3 rounded-lg bg-[#1e3a5f] px-3 py-1 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
                        >
                            {paying ? t('payments.fees.opening') : t('payments.fees.payNow')}
                        </button>
                    )}
                    <button onClick={onToggle} className="text-xs font-medium text-[#1e3a5f] hover:opacity-70">
                        {detail ? t('payments.fees.hide') : t('payments.fees.details')}
                    </button>
                </td>
            </tr>
            {detail && (
                <tr>
                    <td colSpan={5} className="pb-3"><StatementLines statement={detail} /></td>
                </tr>
            )}
        </>
    );
};

export default FeeStatementsPanel;
