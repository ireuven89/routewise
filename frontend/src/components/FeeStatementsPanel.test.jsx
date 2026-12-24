import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';

import FeeStatementsPanel, { StatementLines, StatementStatus, formatMonth } from './FeeStatementsPanel';
import { LanguageProvider } from '../context/LanguageContext';
import { paymentsAPI } from '../api/client';

jest.mock('../api/client', () => ({
    paymentsAPI: {
        getFees: jest.fn(),
        getFeeStatement: jest.fn(),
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
