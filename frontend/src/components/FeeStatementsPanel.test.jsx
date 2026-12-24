import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';

import FeeStatementsPanel, { StatementLines, StatementStatus, formatMonth } from './FeeStatementsPanel';
import { LanguageProvider } from '../context/LanguageContext';
import { paymentsAPI } from '../api/client';

jest.mock('../api/client', () => ({
    paymentsAPI: {
        getFees: jest.fn(),
        getFeeStatement: jest.fn(),
        startFeeCheckout: jest.fn(),
    },
}));

const renderWithLanguage = (ui) => render(<LanguageProvider>{ui}</LanguageProvider>);

// Intl puts bidi marks / non-breaking spaces into Hebrew amounts.
const plain = (s) => s.replace(/[\u200e\u200f\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim();

const makeStatement = (overrides = {}) => ({
    id: 4,
    organization_id: 10,
    month: '2026-11',
    currency: 'ILS',
    collected_agorot: 200000,
    fee_agorot: 10000,
    status: 'open',
    paid_at: null,
    paid_reference: null,
    ...overrides,
});

const makeFees = (overrides = {}) => ({
    currency: 'ILS',
    statements: [makeStatement()],
    open_fee_agorot: 10000,
    unbilled_fee_agorot: 2550,
    payment_instructions: 'Bank Leumi 12-345-678\nBit 050-0000000',
    ...overrides,
});

const statementWithLines = (overrides = {}) => ({
    ...makeStatement(),
    lines: [
        { id: 1, kind: 'charge', payment_id: 7, refund_id: null, job_title: 'Fix boiler', customer_name: 'Dana',
            method: 'bit', occurred_at: '2026-11-10T10:00:00', amount_agorot: 45050, fee_agorot: 2253 },
        { id: 2, kind: 'credit', payment_id: 7, refund_id: 3, job_title: 'Old leak', customer_name: '',
            method: null, occurred_at: null, amount_agorot: -10000, fee_agorot: -500 },
    ],
    ...overrides,
});

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('language', 'en');
    jest.clearAllMocks();
});

// ─── formatMonth ─────────────────────────────────────────────────────────────

describe('formatMonth', () => {
    it.each([
        ['2026-11', '11/2026'],
        ['2027-01', '01/2027'],
        ['2026', '2026'],
        ['', ''],
        [null, ''],
        [undefined, ''],
    ])('%p -> %p', (input, expected) => {
        expect(formatMonth(input)).toBe(expected);
    });
});

// ─── StatementStatus ─────────────────────────────────────────────────────────

describe('StatementStatus', () => {
    it.each([
        ['en', 'open', 'Open'],
        ['en', 'paid', 'Paid'],
        ['he', 'open', 'פתוח'],
        ['he', 'paid', 'שולם'],
    ])('%s %s -> %s', (language, status, label) => {
        localStorage.setItem('language', language);
        renderWithLanguage(<StatementStatus status={status} />);
        expect(screen.getByText(label)).toBeInTheDocument();
    });

    it('colours paid green and open amber', () => {
        const { rerender } = renderWithLanguage(<StatementStatus status="paid" />);
        expect(screen.getByText('Paid')).toHaveClass('text-green-700');
        rerender(<LanguageProvider><StatementStatus status="open" /></LanguageProvider>);
        expect(screen.getByText('Open')).toHaveClass('text-amber-700');
    });
});

// ─── StatementLines ──────────────────────────────────────────────────────────

describe('StatementLines', () => {
    it('lists charges and refund credits with their amounts', () => {
        renderWithLanguage(<StatementLines statement={statementWithLines()} />);
        const table = screen.getByTestId('statement-lines-4');
        const rows = within(table).getAllByRole('row');
        expect(rows).toHaveLength(2);

        expect(rows[0]).toHaveTextContent('Payment');
        expect(rows[0]).toHaveTextContent('Fix boiler');
        expect(rows[0]).toHaveTextContent('· Dana');
        expect(rows[0]).toHaveTextContent('10/11/2026');
        expect(rows[0]).toHaveTextContent('Bit');
        expect(rows[0]).toHaveTextContent('₪450.50');
        expect(rows[0]).toHaveTextContent('₪22.53');

        expect(rows[1]).toHaveTextContent('Refund credit');
        expect(rows[1]).toHaveTextContent('Old leak');
        expect(rows[1]).not.toHaveTextContent('·');
        expect(rows[1]).toHaveTextContent('-₪5');
    });

    it('marks a negative fee green', () => {
        renderWithLanguage(<StatementLines statement={statementWithLines()} />);
        const credit = within(screen.getByTestId('statement-lines-4')).getAllByRole('row')[1];
        const cells = within(credit).getAllByRole('cell');
        expect(cells[cells.length - 1]).toHaveClass('text-green-700');
    });

    it('renders an empty table when there are no lines', () => {
        renderWithLanguage(<StatementLines statement={{ id: 9 }} />);
        expect(within(screen.getByTestId('statement-lines-9')).queryAllByRole('row')).toHaveLength(0);
    });

    it('uses Hebrew labels by default', () => {
        localStorage.removeItem('language');
        renderWithLanguage(<StatementLines statement={statementWithLines()} />);
        expect(screen.getByText('תשלום')).toBeInTheDocument();
        expect(screen.getByText('זיכוי על החזר')).toBeInTheDocument();
    });
});

// ─── FeeStatementsPanel ──────────────────────────────────────────────────────

describe('FeeStatementsPanel', () => {
    it('shows what is due, what is not billed yet, and the statements', async () => {
        paymentsAPI.getFees.mockResolvedValue({ data: makeFees() });
        renderWithLanguage(<FeeStatementsPanel />);

        expect(await screen.findByText('RouteWise fees')).toBeInTheDocument();
        expect(screen.getByTestId('fees-open')).toHaveTextContent('Due now₪100');
        expect(screen.getByTestId('fees-unbilled')).toHaveTextContent('Not billed yet₪25.50');
        expect(screen.getByText("Goes on next month's statement")).toBeInTheDocument();

        const row = screen.getByTestId('statement-row-4');
        expect(row).toHaveTextContent('11/2026');
        expect(row).toHaveTextContent('₪2,000');
        expect(row).toHaveTextContent('₪100');
        expect(row).toHaveTextContent('Open');
        expect(within(row).getByRole('button', { name: 'Details' })).toBeInTheDocument();
        expect(paymentsAPI.getFees).toHaveBeenCalledTimes(1);
    });

    it('shows the payment instructions when a fee is due', async () => {
        paymentsAPI.getFees.mockResolvedValue({ data: makeFees() });
        renderWithLanguage(<FeeStatementsPanel />);

        const box = await screen.findByTestId('fees-instructions');
        expect(box).toHaveTextContent('How to pay');
        expect(box).toHaveTextContent('Bank Leumi 12-345-678');
        expect(box).toHaveTextContent('Bit 050-0000000');
    });

    it.each([
        ['nothing is due', { open_fee_agorot: 0 }],
        ['only a credit is open', { open_fee_agorot: -500 }],
        ['there are no instructions', { payment_instructions: '' }],
        ['instructions are missing', { payment_instructions: undefined }],
    ])('hides the payment instructions when %s', async (_name, overrides) => {
        paymentsAPI.getFees.mockResolvedValue({ data: makeFees(overrides) });
        renderWithLanguage(<FeeStatementsPanel />);

        await screen.findByTestId('fees-panel');
        expect(screen.queryByTestId('fees-instructions')).not.toBeInTheDocument();
    });

    it('shows an empty state without statements', async () => {
        paymentsAPI.getFees.mockResolvedValue({ data: makeFees({ statements: [], open_fee_agorot: 0 }) });
        renderWithLanguage(<FeeStatementsPanel />);

        expect(await screen.findByText('No statements yet')).toBeInTheDocument();
        expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    it('treats missing statements as none', async () => {
        paymentsAPI.getFees.mockResolvedValue({ data: makeFees({ statements: null }) });
        renderWithLanguage(<FeeStatementsPanel />);
        expect(await screen.findByText('No statements yet')).toBeInTheDocument();
    });

    it('toggles a statement\'s lines with Details / Hide', async () => {
        paymentsAPI.getFees.mockResolvedValue({ data: makeFees() });
        paymentsAPI.getFeeStatement.mockResolvedValue({ data: statementWithLines() });
        renderWithLanguage(<FeeStatementsPanel />);

        userEvent.click(await screen.findByRole('button', { name: 'Details' }));

        expect(await screen.findByTestId('statement-lines-4')).toBeInTheDocument();
        expect(paymentsAPI.getFeeStatement).toHaveBeenCalledWith(4);
        expect(screen.getByText('Fix boiler')).toBeInTheDocument();

        userEvent.click(screen.getByRole('button', { name: 'Hide' }));
        expect(screen.queryByTestId('statement-lines-4')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Details' })).toBeInTheDocument();
        // hiding doesn't refetch
        expect(paymentsAPI.getFeeStatement).toHaveBeenCalledTimes(1);
    });

    it('keeps the panel and shows an error when a statement fails to load', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        paymentsAPI.getFees.mockResolvedValue({ data: makeFees() });
        paymentsAPI.getFeeStatement.mockRejectedValue(new Error('boom'));
        renderWithLanguage(<FeeStatementsPanel />);

        userEvent.click(await screen.findByRole('button', { name: 'Details' }));

        expect(await screen.findByText('Failed to load RouteWise fees')).toBeInTheDocument();
        expect(screen.getByTestId('fees-panel')).toBeInTheDocument();
        expect(screen.queryByTestId('statement-lines-4')).not.toBeInTheDocument();
        console.error.mockRestore();
    });

    it('shows only an error when the fees fail to load', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        paymentsAPI.getFees.mockRejectedValue(new Error('boom'));
        renderWithLanguage(<FeeStatementsPanel />);

        expect(await screen.findByText('Failed to load RouteWise fees')).toBeInTheDocument();
        expect(screen.queryByTestId('fees-panel')).not.toBeInTheDocument();
        console.error.mockRestore();
    });

    it('renders nothing while loading', () => {
        paymentsAPI.getFees.mockReturnValue(new Promise(() => {}));
        const { container } = renderWithLanguage(<FeeStatementsPanel />);
        expect(container).toBeEmptyDOMElement();
    });

    it('is in Hebrew by default', async () => {
        localStorage.removeItem('language');
        paymentsAPI.getFees.mockResolvedValue({ data: makeFees({ statements: [makeStatement({ status: 'paid' })] }) });
        renderWithLanguage(<FeeStatementsPanel />);

        expect(await screen.findByText('עמלות RouteWise')).toBeInTheDocument();
        expect(screen.getByText('לתשלום עכשיו')).toBeInTheDocument();
        expect(screen.getByText('טרם חויב')).toBeInTheDocument();
        expect(screen.getByText('איך משלמים')).toBeInTheDocument();
        expect(screen.getByText('שולם')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'פירוט' })).toBeInTheDocument();
        expect(plain(screen.getByTestId('fees-open').textContent)).toContain('100');
    });

    it('shows the Hebrew load error by default', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        localStorage.removeItem('language');
        paymentsAPI.getFees.mockRejectedValue(new Error('boom'));
        renderWithLanguage(<FeeStatementsPanel />);

        expect(await screen.findByText('טעינת עמלות RouteWise נכשלה')).toBeInTheDocument();
        console.error.mockRestore();
    });
});

// ─── Pay now ─────────────────────────────────────────────────────────────────

describe('FeeStatementsPanel — Pay now', () => {
    const originalLocation = window.location;
    let assign;

    // jsdom's window.location can't be spied on; swap in a stub and restore it afterwards.
    const setLocation = (search = '') => {
        assign = jest.fn();
        delete window.location;
        window.location = { ...originalLocation, href: `http://localhost/payments${search}`, search, assign };
    };

    beforeEach(() => setLocation());

    afterEach(() => {
        window.location = originalLocation;
        if (console.error.mockRestore) console.error.mockRestore();
    });

    const twoStatements = (overrides = {}) => makeFees({
        online_payment: true,
        statements: [makeStatement({ id: 4 }), makeStatement({ id: 5, month: '2026-10', status: 'paid' })],
        ...overrides,
    });

    const httpError = (status) => Object.assign(new Error(`HTTP ${status}`), { response: { status } });

    it('shows Pay now only on open statements when online payment is on', async () => {
        paymentsAPI.getFees.mockResolvedValue({ data: twoStatements() });
        renderWithLanguage(<FeeStatementsPanel />);

        const openRow = await screen.findByTestId('statement-row-4');
        expect(within(openRow).getByRole('button', { name: 'Pay now' })).toBeEnabled();
        expect(screen.getByTestId('pay-now-4')).toBeInTheDocument();
        expect(screen.queryByTestId('pay-now-5')).not.toBeInTheDocument();
        expect(within(screen.getByTestId('statement-row-5')).queryByRole('button', { name: 'Pay now' })).not.toBeInTheDocument();
        expect(screen.getByTestId('fees-pay-hint')).toHaveTextContent('Pay by card or Bit');
    });

    it.each([
        ['false', { online_payment: false }],
        ['missing', { online_payment: undefined }],
    ])('hides Pay now and the hint when online_payment is %s', async (_name, overrides) => {
        paymentsAPI.getFees.mockResolvedValue({ data: twoStatements(overrides) });
        renderWithLanguage(<FeeStatementsPanel />);

        await screen.findByTestId('statement-row-4');
        expect(screen.queryByRole('button', { name: 'Pay now' })).not.toBeInTheDocument();
        expect(screen.queryByTestId('fees-pay-hint')).not.toBeInTheDocument();
    });

    it('hides the pay hint when nothing is due', async () => {
        paymentsAPI.getFees.mockResolvedValue({ data: twoStatements({ open_fee_agorot: 0 }) });
        renderWithLanguage(<FeeStatementsPanel />);

        await screen.findByTestId('fees-panel');
        expect(screen.queryByTestId('fees-pay-hint')).not.toBeInTheDocument();
    });

    it('starts the checkout and sends the browser to the payment page', async () => {
        paymentsAPI.getFees.mockResolvedValue({ data: twoStatements() });
        paymentsAPI.startFeeCheckout.mockResolvedValue({
            data: { id: 9, statement_id: 4, checkout_url: 'https://pay.example.com/c/abc', status: 'pending' },
        });
        renderWithLanguage(<FeeStatementsPanel />);

        userEvent.click(await screen.findByRole('button', { name: 'Pay now' }));

        await waitFor(() => expect(assign).toHaveBeenCalledWith('https://pay.example.com/c/abc'));
        expect(paymentsAPI.startFeeCheckout).toHaveBeenCalledTimes(1);
        expect(paymentsAPI.startFeeCheckout).toHaveBeenCalledWith(4);
        // Still "Opening…" while the browser navigates away.
        expect(screen.getByTestId('pay-now-4')).toHaveTextContent('Opening…');
    });

    it('disables the button and shows Opening… while the checkout is pending', async () => {
        paymentsAPI.getFees.mockResolvedValue({
            data: twoStatements({ statements: [makeStatement({ id: 4 }), makeStatement({ id: 6, month: '2026-09' })] }),
        });
        let resolve;
        paymentsAPI.startFeeCheckout.mockReturnValue(new Promise((r) => { resolve = r; }));
        renderWithLanguage(<FeeStatementsPanel />);

        userEvent.click(await screen.findByTestId('pay-now-4'));

        const btn = screen.getByTestId('pay-now-4');
        expect(btn).toBeDisabled();
        expect(btn).toHaveTextContent('Opening…');
        // Other open statements can't start a second checkout meanwhile.
        expect(screen.getByTestId('pay-now-6')).toBeDisabled();
        expect(screen.getByTestId('pay-now-6')).toHaveTextContent('Pay now');

        userEvent.click(btn);
        expect(paymentsAPI.startFeeCheckout).toHaveBeenCalledTimes(1);

        resolve({ data: { checkout_url: 'https://pay.example.com/c/x' } });
        await waitFor(() => expect(assign).toHaveBeenCalledWith('https://pay.example.com/c/x'));
    });

    it('shows alreadyPaid and reloads the fees on 409', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        let resolveReload;
        paymentsAPI.getFees
            .mockResolvedValueOnce({ data: twoStatements() })
            .mockReturnValueOnce(new Promise((r) => { resolveReload = r; }));
        paymentsAPI.startFeeCheckout.mockRejectedValue(httpError(409));
        renderWithLanguage(<FeeStatementsPanel />);

        userEvent.click(await screen.findByRole('button', { name: 'Pay now' }));

        await waitFor(() => expect(paymentsAPI.getFees).toHaveBeenCalledTimes(2));
        expect(assign).not.toHaveBeenCalled();

        resolveReload({
            data: twoStatements({ open_fee_agorot: 0, statements: [makeStatement({ id: 4, status: 'paid' })] }),
        });
        expect(await screen.findByText('This statement is already paid.')).toBeInTheDocument();
        expect(screen.queryByTestId('pay-now-4')).not.toBeInTheDocument();
        expect(within(screen.getByTestId('statement-row-4')).getByText('Paid')).toBeInTheDocument();
    });

    // Regression: the reload's success used to clear the alreadyPaid message.
    it('keeps the alreadyPaid message after the reload finishes', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        paymentsAPI.getFees
            .mockResolvedValueOnce({ data: twoStatements() })
            .mockResolvedValueOnce({
                data: twoStatements({ open_fee_agorot: 0, statements: [makeStatement({ id: 4, status: 'paid' })] }),
            });
        paymentsAPI.startFeeCheckout.mockRejectedValue(httpError(409));
        renderWithLanguage(<FeeStatementsPanel />);

        userEvent.click(await screen.findByRole('button', { name: 'Pay now' }));

        await waitFor(() => expect(screen.queryByTestId('pay-now-4')).not.toBeInTheDocument());
        expect(screen.getByText('This statement is already paid.')).toBeInTheDocument();
    });

    it('shows payUnavailable on 503 and re-enables the button', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        paymentsAPI.getFees.mockResolvedValue({ data: twoStatements() });
        paymentsAPI.startFeeCheckout.mockRejectedValue(httpError(503));
        renderWithLanguage(<FeeStatementsPanel />);

        userEvent.click(await screen.findByRole('button', { name: 'Pay now' }));

        expect(await screen.findByText('Online payment is not available right now.')).toBeInTheDocument();
        expect(screen.getByTestId('pay-now-4')).toBeEnabled();
        expect(screen.getByTestId('pay-now-4')).toHaveTextContent('Pay now');
        expect(paymentsAPI.getFees).toHaveBeenCalledTimes(1);
        expect(assign).not.toHaveBeenCalled();
    });

    it.each([
        ['a 500', () => Promise.reject(httpError(500))],
        ['a network error', () => Promise.reject(new Error('Network Error'))],
        ['a response without checkout_url', () => Promise.resolve({ data: { id: 9, checkout_url: null } })],
    ])('shows payFailed on %s', async (_name, impl) => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        paymentsAPI.getFees.mockResolvedValue({ data: twoStatements() });
        paymentsAPI.startFeeCheckout.mockImplementation(impl);
        renderWithLanguage(<FeeStatementsPanel />);

        userEvent.click(await screen.findByRole('button', { name: 'Pay now' }));

        expect(await screen.findByText('Could not open the payment page. Try again.')).toBeInTheDocument();
        expect(screen.getByTestId('pay-now-4')).toBeEnabled();
        expect(screen.getByTestId('fees-panel')).toBeInTheDocument();
        expect(assign).not.toHaveBeenCalled();
    });

    it('clears the previous error when trying again', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        paymentsAPI.getFees.mockResolvedValue({ data: twoStatements() });
        paymentsAPI.startFeeCheckout
            .mockRejectedValueOnce(httpError(500))
            .mockReturnValueOnce(new Promise(() => {}));
        renderWithLanguage(<FeeStatementsPanel />);

        userEvent.click(await screen.findByRole('button', { name: 'Pay now' }));
        expect(await screen.findByText('Could not open the payment page. Try again.')).toBeInTheDocument();

        userEvent.click(screen.getByTestId('pay-now-4'));
        await waitFor(() =>
            expect(screen.queryByText('Could not open the payment page. Try again.')).not.toBeInTheDocument());
    });

    it('shows the returned notice and Refresh reloads the fees', async () => {
        setLocation('?fee_checkout=returned');
        paymentsAPI.getFees
            .mockResolvedValueOnce({ data: twoStatements() })
            .mockResolvedValueOnce({
                data: twoStatements({ open_fee_agorot: 0, statements: [makeStatement({ id: 4, status: 'paid' })] }),
            });
        renderWithLanguage(<FeeStatementsPanel />);

        const notice = await screen.findByTestId('fees-returned');
        expect(notice).toHaveTextContent('Thanks! The statement is marked paid as soon as the payment is confirmed');
        expect(screen.getByTestId('pay-now-4')).toBeInTheDocument();

        userEvent.click(within(notice).getByRole('button', { name: 'Refresh' }));

        await waitFor(() => expect(paymentsAPI.getFees).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(screen.queryByTestId('pay-now-4')).not.toBeInTheDocument());
        expect(within(screen.getByTestId('statement-row-4')).getByText('Paid')).toBeInTheDocument();
    });

    it.each([
        ['no query', ''],
        ['another fee_checkout value', '?fee_checkout=cancelled'],
    ])('does not show the returned notice with %s', async (_name, search) => {
        setLocation(search);
        paymentsAPI.getFees.mockResolvedValue({ data: twoStatements() });
        renderWithLanguage(<FeeStatementsPanel />);

        await screen.findByTestId('fees-panel');
        expect(screen.queryByTestId('fees-returned')).not.toBeInTheDocument();
    });

    it('is in Hebrew by default', async () => {
        localStorage.removeItem('language');
        setLocation('?fee_checkout=returned');
        let resolve;
        paymentsAPI.getFees.mockResolvedValue({ data: twoStatements() });
        paymentsAPI.startFeeCheckout.mockReturnValue(new Promise((r) => { resolve = r; }));
        renderWithLanguage(<FeeStatementsPanel />);

        const btn = await screen.findByRole('button', { name: 'לתשלום' });
        expect(btn).toHaveAttribute('data-testid', 'pay-now-4');
        expect(screen.getByTestId('fees-pay-hint')).toHaveTextContent('תשלום בכרטיס אשראי או בביט');
        expect(screen.getByTestId('fees-returned')).toHaveTextContent('תודה!');
        expect(screen.getByRole('button', { name: 'רענון' })).toBeInTheDocument();

        userEvent.click(btn);
        expect(screen.getByTestId('pay-now-4')).toHaveTextContent('פותח…');
        resolve({ data: { checkout_url: 'https://pay.example.com/c/he' } });
        await waitFor(() => expect(assign).toHaveBeenCalledWith('https://pay.example.com/c/he'));
    });

    it.each([
        [409, 'הדוח הזה כבר שולם.'],
        [503, 'תשלום מקוון אינו זמין כרגע.'],
        [500, 'לא הצלחנו לפתוח את דף התשלום. נסו שוב.'],
    ])('shows the Hebrew error for %s', async (status, message) => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        localStorage.removeItem('language');
        paymentsAPI.getFees
            .mockResolvedValueOnce({ data: twoStatements() })
            .mockResolvedValue({ data: twoStatements() }); // 409 reloads the fees
        paymentsAPI.startFeeCheckout.mockRejectedValue(httpError(status));
        renderWithLanguage(<FeeStatementsPanel />);

        userEvent.click(await screen.findByRole('button', { name: 'לתשלום' }));
        expect(await screen.findByText(message)).toBeInTheDocument();
    });
});
