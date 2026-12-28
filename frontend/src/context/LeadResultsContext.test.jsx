import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom';

import { LEADS_POLL_MS, LeadResultsProvider, useOnNewWin } from './LeadResultsContext';
import { LanguageProvider } from './LanguageContext';
import LeadResultsList from '../components/LeadResultsList';
import Navbar from '../components/Navbar';
import WonLeadsAlert from '../components/WonLeadsAlert';
import { leadsAPI } from '../api/client';

jest.mock('../api/client', () => ({ leadsAPI: { getResults: jest.fn(), markSeen: jest.fn() } }));
let mockUser;
jest.mock('./AuthContext', () => ({
    useAuth: () => ({ user: mockUser, organization: mockUser && { id: 1, name: 'Acme', industry: 'hvac' }, logout: () => {} }),
}));

const result = (overrides = {}) => ({
    request_id: 5, service_type: 'hvac', address: 'Herzl 1', price: 350, won: true, outcome: 'won', seen: false,
    customer_name: 'Dana', customer_phone: '+972501234567', job_id: 9, decided_at: '2026-12-28T10:00:00Z', ...overrides,
});
const answer = (...results) => ({ data: { results } });

const onNewWin = jest.fn();
const Page = () => {
    useOnNewWin(onNewWin);
    return <><Navbar /><WonLeadsAlert /><LeadResultsList /></>;
};
const show = (path = '/dashboard') => render(
    <MemoryRouter initialEntries={[path]}>
        <LanguageProvider><LeadResultsProvider><Page /></LeadResultsProvider></LanguageProvider>
    </MemoryRouter>
);

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('language', 'en');
    jest.clearAllMocks();
    mockUser = { id: 1 };
});
afterEach(() => jest.useRealTimers());

it('alerts about a won job with the customer to call, and counts it in the menu', async () => {
    leadsAPI.getResults.mockResolvedValue(answer(result()));
    show();

    const alert = await screen.findByTestId('won-leads');
    expect(within(alert).getByText('You won a job!')).toBeInTheDocument();
    expect(within(alert).getByText('Dana')).toBeInTheDocument();
    expect(within(alert).getByRole('link', { name: /050-123-4567/ })).toHaveAttribute('href', expect.stringContaining('tel:'));
    expect(within(alert).getByRole('link', { name: 'Open job' })).toHaveAttribute('href', '/jobs?job=9');
    expect(screen.getAllByText('1 new won').length).toBeGreaterThan(0);
    expect(screen.queryByText('Results')).not.toBeInTheDocument();
});

it('"Got it" clears the alert and the count, and moves the win to the results', async () => {
    leadsAPI.getResults.mockResolvedValue(answer(result()));
    leadsAPI.markSeen.mockResolvedValue({});
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Got it' }));

    await waitFor(() => expect(screen.queryByTestId('won-leads')).not.toBeInTheDocument());
    expect(leadsAPI.markSeen).toHaveBeenCalledWith(5);
    expect(screen.queryByText('1 new won')).not.toBeInTheDocument();
    expect(screen.getByTestId('result-5')).toHaveTextContent('Won');
});

it('keeps the alert when saving "Got it" fails', async () => {
    window.alert = jest.fn();
    leadsAPI.getResults.mockResolvedValue(answer(result()));
    leadsAPI.markSeen.mockRejectedValue(new Error('offline'));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Got it' }));
    await waitFor(() => expect(window.alert).toHaveBeenCalled());
    expect(screen.getByTestId('won-leads')).toBeInTheDocument();
});

it('shows a lead that went to someone else as not chosen, without an alert', async () => {
    leadsAPI.getResults.mockResolvedValue(answer(result({ won: false, outcome: 'not_chosen', seen: true, customer_name: undefined, job_id: undefined })));
    show();
    expect(await screen.findByTestId('result-5')).toHaveTextContent('Not chosen');
    expect(screen.queryByTestId('won-leads')).not.toBeInTheDocument();
});

it('notices a win while the page is open and tells the page once', async () => {
    jest.useFakeTimers();
    leadsAPI.getResults.mockResolvedValueOnce(answer()).mockResolvedValue(answer(result()));
    show();
    await act(async () => {});
    expect(screen.queryByTestId('won-leads')).not.toBeInTheDocument();

    await act(async () => { jest.advanceTimersByTime(LEADS_POLL_MS); });
    expect(screen.getByTestId('won-leads')).toBeInTheDocument();
    await act(async () => { jest.advanceTimersByTime(LEADS_POLL_MS); });
    expect(onNewWin).toHaveBeenCalledTimes(1);
});

it('does not treat wins that were already waiting as new arrivals', async () => {
    leadsAPI.getResults.mockResolvedValue(answer(result()));
    show();
    await screen.findByTestId('won-leads');
    expect(onNewWin).not.toHaveBeenCalled();
});

it.each([
    ['logged out', null, '/dashboard'],
    ['on the customer page', { id: 1 }, '/find-service/requests/abc'],
])('asks the server for nothing when %s', async (_, user, path) => {
    mockUser = user;
    show(path);
    await act(async () => {});
    expect(leadsAPI.getResults).not.toHaveBeenCalled();
});

it.each([
    ['cancelled_by_us', 'You cancelled'],
    ['customer_cancelled', 'Customer cancelled'],
])('lists a lead that ended as %s without an alert', async (outcome, label) => {
    leadsAPI.getResults.mockResolvedValue(answer(result({ won: false, outcome, seen: true, job_id: undefined })));
    show();
    expect(await screen.findByTestId('result-5')).toHaveTextContent(label);
    expect(screen.queryByTestId('won-leads')).not.toBeInTheDocument();
});
