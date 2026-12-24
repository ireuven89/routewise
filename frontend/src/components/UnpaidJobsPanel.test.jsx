import { render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';

import UnpaidJobsPanel from './UnpaidJobsPanel';
import { LanguageProvider } from '../context/LanguageContext';

const renderWithLanguage = (ui) => render(<LanguageProvider>{ui}</LanguageProvider>);

const makeJob = (overrides = {}) => ({
    job_id: 5,
    organization_id: 10,
    organization_name: 'Acme Plumbing',
    title: 'Fix boiler',
    customer_name: 'Dana',
    price_agorot: 45050,
    completed_at: '2026-12-01T10:00:00',
    payment_status: null,
    ...overrides,
});

const resolved = (data) => jest.fn().mockResolvedValue({ data });

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('language', 'en');
});

describe('UnpaidJobsPanel', () => {
    it('lists flagged jobs with the threshold in the subtitle', async () => {
        const fetchJobs = resolved({ after_days: 7, jobs: [makeJob()] });
        renderWithLanguage(<UnpaidJobsPanel fetchJobs={fetchJobs} />);

        const row = await screen.findByTestId('unpaid-job-5');
        expect(screen.getByText('Completed jobs with no payment')).toBeInTheDocument();
        expect(screen.getByText(/Completed more than 7 days ago/)).toBeInTheDocument();
        expect(row).toHaveTextContent('Fix boiler');
        expect(row).toHaveTextContent('Dana');
        expect(row).toHaveTextContent('01/12/2026');
        expect(row).toHaveTextContent('₪450.50');
        expect(fetchJobs).toHaveBeenCalledTimes(1);
    });

    it.each([
        [null, 'Not requested'],
        [undefined, 'Not requested'],
        ['pending', 'Awaiting payment'],
        ['cancelled', 'Cancelled'],
        ['failed', 'Failed'],
    ])('payment_status %p shows %p', async (status, label) => {
        renderWithLanguage(<UnpaidJobsPanel fetchJobs={resolved({ after_days: 7, jobs: [makeJob({ payment_status: status })] })} />);
        const row = await screen.findByTestId('unpaid-job-5');
        const cells = within(row).getAllByRole('cell');
        expect(cells[cells.length - 1]).toHaveTextContent(label);
    });

    it('hides the provider column by default', async () => {
        renderWithLanguage(<UnpaidJobsPanel fetchJobs={resolved({ after_days: 7, jobs: [makeJob()] })} />);
        const row = await screen.findByTestId('unpaid-job-5');
        expect(screen.queryByRole('columnheader', { name: 'Provider' })).not.toBeInTheDocument();
        expect(row).not.toHaveTextContent('Acme Plumbing');
    });

    it('adds a provider column for the admin view', async () => {
        renderWithLanguage(
            <UnpaidJobsPanel fetchJobs={resolved({ after_days: 3, jobs: [makeJob()] })} showOrganization title="All providers" />
        );
        const row = await screen.findByTestId('unpaid-job-5');
        expect(screen.getByRole('columnheader', { name: 'Provider' })).toBeInTheDocument();
        expect(within(row).getAllByRole('cell')[0]).toHaveTextContent('Acme Plumbing');
        expect(screen.getByText('All providers')).toBeInTheDocument();
        expect(screen.queryByText('Completed jobs with no payment')).not.toBeInTheDocument();
    });

    it('shows the empty state when nothing is flagged', async () => {
        renderWithLanguage(<UnpaidJobsPanel fetchJobs={resolved({ after_days: 7, jobs: [] })} />);
        expect(await screen.findByText('Every completed job has a payment recorded.')).toBeInTheDocument();
        expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    it('treats missing jobs as none', async () => {
        renderWithLanguage(<UnpaidJobsPanel fetchJobs={resolved({ after_days: 7 })} />);
        expect(await screen.findByText('Every completed job has a payment recorded.')).toBeInTheDocument();
    });

    it('renders nothing when empty and hideWhenEmpty is set', async () => {
        const fetchJobs = resolved({ after_days: 7, jobs: [] });
        const { container } = renderWithLanguage(<UnpaidJobsPanel fetchJobs={fetchJobs} hideWhenEmpty />);
        await waitFor(() => expect(fetchJobs).toHaveBeenCalled());
        await waitFor(() => expect(container).toBeEmptyDOMElement());
    });

    it('still shows flagged jobs when hideWhenEmpty is set', async () => {
        renderWithLanguage(<UnpaidJobsPanel fetchJobs={resolved({ after_days: 7, jobs: [makeJob()] })} hideWhenEmpty />);
        expect(await screen.findByTestId('unpaid-job-5')).toBeInTheDocument();
    });

    it('renders nothing when loading fails', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        const fetchJobs = jest.fn().mockRejectedValue(new Error('boom'));
        const { container } = renderWithLanguage(<UnpaidJobsPanel fetchJobs={fetchJobs} />);
        await waitFor(() => expect(console.error).toHaveBeenCalled());
        expect(container).toBeEmptyDOMElement();
        console.error.mockRestore();
    });

    it('is in Hebrew by default', async () => {
        localStorage.removeItem('language');
        renderWithLanguage(
            <UnpaidJobsPanel
                fetchJobs={resolved({ after_days: 7, jobs: [makeJob(), makeJob({ job_id: 6, payment_status: 'pending' })] })}
                showOrganization
            />
        );
        await screen.findByTestId('unpaid-job-5');
        expect(screen.getByText('עבודות שהושלמו ללא תשלום')).toBeInTheDocument();
        expect(screen.getByText(/הושלמו לפני יותר מ-7 ימים/)).toBeInTheDocument();
        expect(screen.getByText('לא נשלחה בקשה')).toBeInTheDocument();
        expect(screen.getByText('ממתין לתשלום')).toBeInTheDocument();
        expect(screen.getByRole('columnheader', { name: 'נותן שירות' })).toBeInTheDocument();
    });

    it('shows the Hebrew empty state by default', async () => {
        localStorage.removeItem('language');
        renderWithLanguage(<UnpaidJobsPanel fetchJobs={resolved({ after_days: 7, jobs: [] })} />);
        expect(await screen.findByText('לכל העבודות שהושלמו יש תשלום רשום.')).toBeInTheDocument();
    });
});
