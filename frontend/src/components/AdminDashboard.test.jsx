import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { format } from 'date-fns';

import AdminDashboard from './AdminDashboard';
import { LanguageProvider } from '../context/LanguageContext';
import { adminAPI } from '../api/client';
import { downloadCsv } from '../utils/csv';

jest.mock('../api/client', () => ({ adminAPI: { getDashboard: jest.fn() } }));
jest.mock('../utils/csv', () => ({ downloadCsv: jest.fn() }));

const totals = (o = {}) => ({
    payment_count: 0, collected_agorot: 0, refunded_agorot: 0, fee_agorot: 0, fee_received_agorot: 0,
    fee_owed_agorot: 0, jobs_completed: 0, balance_agorot: 0, ...o,
});
const payment = (o) => ({
    job_id: 1, job_title: 'Fix AC', customer_name: 'Dana', refunded_agorot: 0, fee_state: 'owed',
    method: 'bit', status: 'paid', date: '2026-12-10T10:00:00Z', ...o,
});
const dashboard = () => ({
    month: '2026-12',
    totals: totals({ payment_count: 2, collected_agorot: 140000, refunded_agorot: 10000, fee_agorot: 7000,
        fee_received_agorot: 2000, fee_owed_agorot: 5000, jobs_completed: 4, balance_agorot: 12500 }),
    jobs_by_service: [{ service_type: 'hvac', count: 3 }, { service_type: 'other', count: 1 }],
    providers: [
        { organization_id: 1, organization_name: 'Cool Air', ...totals({ balance_agorot: 12500 }) },
        { organization_id: 2, organization_name: 'Pipes', ...totals({ balance_agorot: -300 }) },
    ],
    payments: [
        payment({ id: 11, organization_id: 1, organization_name: 'Cool Air', amount_agorot: 110000, refunded_agorot: 10000, fee_agorot: 5000 }),
        payment({ id: 12, organization_id: 2, organization_name: 'Pipes', amount_agorot: 40000, fee_agorot: 2000, fee_state: 'received', method: 'cash', job_title: 'plumbing request', from_request: true }),
        payment({ id: 13, organization_id: 2, organization_name: 'Pipes', amount_agorot: 5000, fee_agorot: 0, fee_state: null, method: null, status: 'pending' }),
    ],
});

const renderIt = (language = 'en') => {
    localStorage.setItem('language', language);
    return render(<LanguageProvider><AdminDashboard /></LanguageProvider>);
};

beforeEach(() => {
    localStorage.clear();
    jest.clearAllMocks();
    adminAPI.getDashboard.mockResolvedValue({ data: dashboard() });
});

it('shows this month\'s totals and completed jobs by service', async () => {
    renderIt();
    expect(await screen.findByTestId('total-collected')).toHaveTextContent('₪1,400');
    expect(adminAPI.getDashboard).toHaveBeenCalledWith(format(new Date(), 'yyyy-MM'));
    expect(screen.getByTestId('total-refunded')).toHaveTextContent('₪100');
    expect(screen.getByTestId('total-fee')).toHaveTextContent('₪70');
    expect(screen.getByTestId('total-received')).toHaveTextContent('₪20');
    expect(screen.getByTestId('total-owed')).toHaveTextContent('₪50');
    expect(screen.getByTestId('total-balance')).toHaveTextContent('₪125');
    expect(screen.getByTestId('jobs-total')).toHaveTextContent('4');
    expect(screen.getByTestId('jobs-hvac')).toHaveTextContent('Air conditioning3 · 75%');
    expect(screen.getByTestId('jobs-other')).toHaveTextContent('Other1 · 25%');
    expect(screen.getByTestId('provider-2')).toHaveTextContent('₪3 credit');
});

it('filters payments by provider and status, and downloads what is shown', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Pipes' }));
    expect(screen.queryByTestId('admin-payment-11')).not.toBeInTheDocument();
    expect(screen.getByTestId('admin-payment-12')).toBeInTheDocument();
    expect(screen.getByTestId('admin-payment-13')).toHaveTextContent('Awaiting payment');

    await userEvent.selectOptions(screen.getByLabelText('Status'), 'paid');
    expect(screen.queryByTestId('admin-payment-13')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    const [name, rows] = downloadCsv.mock.calls[0];
    expect(name).toMatch(/^routewise-payments-\d{4}-\d{2}\.csv$/);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toEqual(['10/12/2026', 'Pipes', 'Dana', expect.stringMatching(/^Plumbing/), 400, 0, 20, 'Received', 'Cash', 'Paid']);
    // Totals describe the whole month, whatever the filters.
    expect(screen.getByTestId('total-collected')).toHaveTextContent('₪1,400');
});

it('offers no way to change a payment', async () => {
    renderIt();
    const list = await screen.findByTestId('admin-payments');
    expect(within(list).getAllByRole('button').map((b) => b.textContent.trim())).toEqual(['Download CSV']);
});

it('loads another month and clears the provider filter', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Pipes' }));
    fireEvent.change(screen.getByLabelText('Month'), { target: { value: '2026-10' } });
    expect(adminAPI.getDashboard).toHaveBeenLastCalledWith('2026-10');
    expect(await screen.findByTestId('admin-payment-11')).toBeInTheDocument();
});

it('says so when a month is empty', async () => {
    adminAPI.getDashboard.mockResolvedValue({ data: { month: '2026-01', totals: totals(), jobs_by_service: [], providers: [], payments: [] } });
    renderIt();
    expect(await screen.findByText('No jobs were completed in this month')).toBeInTheDocument();
    expect(screen.getByText('No payments to show')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeDisabled();
});

it('can retry after a failure', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    adminAPI.getDashboard.mockRejectedValueOnce(new Error('down'));
    renderIt();
    await userEvent.click(within(await screen.findByRole('alert')).getByRole('button'));
    expect(await screen.findByTestId('total-collected')).toBeInTheDocument();
    console.error.mockRestore();
});

it('works in Hebrew', async () => {
    renderIt('he');
    expect(await screen.findByText('עבודות שהושלמו בחודש')).toBeInTheDocument();
    expect(screen.getByTestId('jobs-hvac')).toHaveTextContent('75%');
});
