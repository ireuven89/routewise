import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import '@testing-library/jest-dom';

import ServiceRequestTracking from './ServiceRequestTracking';
import { LanguageProvider } from '../context/LanguageContext';
import { serviceRequestsAPI } from '../api/client';

jest.mock('../api/client', () => ({
    serviceRequestsAPI: {
        getByToken: jest.fn(),
        awardBid: jest.fn(),
        cancel: jest.fn(),
        reopen: jest.fn(),
    },
}));

const renderTracking = (token = 'tok-123') =>
    render(
        <MemoryRouter initialEntries={[`/find-service/requests/${token}`]}>
            <LanguageProvider>
                <Routes>
                    <Route path="/find-service/requests/:token" element={<ServiceRequestTracking />} />
                </Routes>
            </LanguageProvider>
        </MemoryRouter>
    );

const makeRequest = (overrides = {}) => ({
    id: 'req-1',
    status: 'open',
    ...overrides,
});

const makeBid = (overrides = {}) => ({
    id: 'bid-1',
    organization_name: 'Cool Air Co',
    price: 250,
    eta_minutes: 45,
    message: 'We can be there today',
    status: 'submitted',
    ...overrides,
});

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('language', 'en');
    jest.clearAllMocks();
    window.confirm = jest.fn(() => true);
    window.alert = jest.fn();
});

describe('ServiceRequestTracking page', () => {
    it('shows a loading state while the request is being fetched', async () => {
        let resolvePromise;
        serviceRequestsAPI.getByToken.mockReturnValue(
            new Promise((resolve) => {
                resolvePromise = resolve;
            })
        );

        renderTracking();

        expect(screen.getByText('Loading your request...')).toBeInTheDocument();

        resolvePromise({ data: { request: makeRequest(), bids: [] } });
        await waitFor(() => expect(screen.queryByText('Loading your request...')).not.toBeInTheDocument());
    });

    it('fetches the request by the :token route param', async () => {
        serviceRequestsAPI.getByToken.mockResolvedValue({ data: { request: makeRequest(), bids: [] } });

        renderTracking('my-special-token');

        await waitFor(() => expect(serviceRequestsAPI.getByToken).toHaveBeenCalledWith('my-special-token'));
    });

    it('shows a not-found message when the request lookup fails', async () => {
        serviceRequestsAPI.getByToken.mockRejectedValue(new Error('404'));

        renderTracking();

        expect(await screen.findByText('This request could not be found.')).toBeInTheDocument();
    });

    it('shows the "waiting for offers" status label for an open request with no bids', async () => {
        serviceRequestsAPI.getByToken.mockResolvedValue({ data: { request: makeRequest({ status: 'open' }), bids: [] } });

        renderTracking();

        expect(await screen.findByText('Waiting for offers')).toBeInTheDocument();
        expect(screen.getByText('No offers yet — providers nearby have been notified.')).toBeInTheDocument();
    });

    it('renders bid cards with organization name, price, eta and message', async () => {
        const bid = makeBid();
        serviceRequestsAPI.getByToken.mockResolvedValue({ data: { request: makeRequest(), bids: [bid] } });

        renderTracking();

        expect(await screen.findByText('Cool Air Co')).toBeInTheDocument();
        expect(screen.getByText('₪250')).toBeInTheDocument();
        expect(screen.getByText(/ETA: 45 min/)).toBeInTheDocument();
        expect(screen.getByText('We can be there today')).toBeInTheDocument();
    });

    it('shows the "Choose this provider" button for a submitted bid on an open request', async () => {
        serviceRequestsAPI.getByToken.mockResolvedValue({
            data: { request: makeRequest({ status: 'open' }), bids: [makeBid({ status: 'submitted' })] },
        });

        renderTracking();

        expect(await screen.findByRole('button', { name: 'Choose this provider' })).toBeInTheDocument();
    });

    it('awards a bid: calls awardBid with token + bidId, then reloads the request', async () => {
        serviceRequestsAPI.getByToken
            .mockResolvedValueOnce({
                data: { request: makeRequest({ status: 'open' }), bids: [makeBid({ id: 'bid-9', status: 'submitted' })] },
            })
            .mockResolvedValueOnce({
                data: {
                    request: makeRequest({ status: 'awarded' }),
                    bids: [makeBid({ id: 'bid-9', status: 'awarded' })],
                },
            });
        serviceRequestsAPI.awardBid.mockResolvedValue({ data: {} });

        renderTracking('tok-abc');

        const awardBtn = await screen.findByRole('button', { name: 'Choose this provider' });
        await userEvent.click(awardBtn);

        await waitFor(() => expect(serviceRequestsAPI.awardBid).toHaveBeenCalledWith('tok-abc', 'bid-9'));
        await waitFor(() => expect(serviceRequestsAPI.getByToken).toHaveBeenCalledTimes(2));
        expect(await screen.findByText('You selected Cool Air Co for this job.')).toBeInTheDocument();
    });

    it('shows the awarded banner and badge once a request has a winning bid', async () => {
        serviceRequestsAPI.getByToken.mockResolvedValue({
            data: {
                request: makeRequest({ status: 'awarded' }),
                bids: [makeBid({ status: 'awarded', organization_name: 'Winner Co' })],
            },
        });

        renderTracking();

        expect(await screen.findByText('Provider selected')).toBeInTheDocument();
        expect(screen.getByText('You selected Winner Co for this job.')).toBeInTheDocument();
        expect(screen.getByText('You chose this provider')).toBeInTheDocument();
    });

    it('shows a rejected badge for a losing bid', async () => {
        serviceRequestsAPI.getByToken.mockResolvedValue({
            data: {
                request: makeRequest({ status: 'awarded' }),
                bids: [
                    makeBid({ id: 'b1', status: 'awarded', organization_name: 'Winner Co' }),
                    makeBid({ id: 'b2', status: 'rejected', organization_name: 'Runner Up Co' }),
                ],
            },
        });

        renderTracking();

        expect(await screen.findByText('Runner Up Co')).toBeInTheDocument();
        expect(screen.getByText('Not chosen')).toBeInTheDocument();
    });

    it('does not offer to choose a stray submitted bid on a non-open (awarded) request', async () => {
        serviceRequestsAPI.getByToken.mockResolvedValue({
            data: {
                request: makeRequest({ status: 'awarded' }),
                bids: [
                    makeBid({ id: 'winner', status: 'awarded', organization_name: 'Winner Co' }),
                    makeBid({ id: 'straggler', status: 'submitted', organization_name: 'Straggler Co' }),
                ],
            },
        });

        renderTracking();

        expect(await screen.findByText('Straggler Co')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Choose this provider' })).not.toBeInTheDocument();
    });

    it('does not award when the customer backs out of the confirmation', async () => {
        window.confirm.mockReturnValue(false);
        serviceRequestsAPI.getByToken.mockResolvedValue({ data: { request: makeRequest(), bids: [makeBid()] } });
        renderTracking();

        await userEvent.click(await screen.findByRole('button', { name: 'Choose this provider' }));

        expect(window.confirm).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(screen.getByRole('button', { name: 'Choose this provider' })).not.toBeDisabled());
        expect(serviceRequestsAPI.awardBid).not.toHaveBeenCalled();
    });

    it('says so when choosing a provider fails', async () => {
        serviceRequestsAPI.getByToken.mockResolvedValue({ data: { request: makeRequest(), bids: [makeBid()] } });
        serviceRequestsAPI.awardBid.mockRejectedValue(new Error('network'));
        renderTracking();

        await userEvent.click(await screen.findByRole('button', { name: 'Choose this provider' }));

        await waitFor(() => expect(window.alert).toHaveBeenCalledWith('Could not choose this provider. Please try again.'));
    });

    it('keeps the offers on screen when a refresh fails', async () => {
        serviceRequestsAPI.getByToken
            .mockResolvedValueOnce({ data: { request: makeRequest(), bids: [makeBid()] } })
            .mockRejectedValueOnce(new Error('offline'));
        renderTracking();

        await userEvent.click(await screen.findByRole('button', { name: /Refresh/ }));

        await waitFor(() => expect(window.alert).toHaveBeenCalledWith('Could not refresh. Check your connection.'));
        expect(screen.getByText('Cool Air Co')).toBeInTheDocument();
    });

    it('refreshes the request when the Refresh button is clicked', async () => {
        serviceRequestsAPI.getByToken.mockResolvedValue({ data: { request: makeRequest(), bids: [] } });

        renderTracking();

        await screen.findByText('No offers yet — providers nearby have been notified.');
        await userEvent.click(screen.getByRole('button', { name: /Refresh/ }));

        await waitFor(() => expect(serviceRequestsAPI.getByToken).toHaveBeenCalledTimes(2));
    });

    it('lets the customer cancel while no provider was chosen', async () => {
        serviceRequestsAPI.getByToken
            .mockResolvedValueOnce({ data: { request: makeRequest(), bids: [makeBid()] } })
            .mockResolvedValue({ data: { request: makeRequest({ status: 'cancelled' }), bids: [] } });
        serviceRequestsAPI.cancel.mockResolvedValue({});
        renderTracking();
        await userEvent.click(await screen.findByRole('button', { name: 'Cancel request' }));

        expect(await screen.findByText(/You cancelled this request/)).toBeInTheDocument();
        expect(serviceRequestsAPI.cancel).toHaveBeenCalledWith('tok-123');
        expect(screen.queryByText('Offers received')).not.toBeInTheDocument();
    });

    it('does not cancel when the customer backs out, and says so when it fails', async () => {
        serviceRequestsAPI.getByToken.mockResolvedValue({ data: { request: makeRequest(), bids: [] } });
        serviceRequestsAPI.cancel.mockRejectedValue(new Error('offline'));
        window.confirm.mockReturnValueOnce(false);
        renderTracking();
        await userEvent.click(await screen.findByRole('button', { name: 'Cancel request' }));
        expect(serviceRequestsAPI.cancel).not.toHaveBeenCalled();

        await userEvent.click(screen.getByRole('button', { name: 'Cancel request' }));
        await waitFor(() => expect(window.alert).toHaveBeenCalledWith('Could not cancel. Please try again.'));
    });

    it('cannot be cancelled once a provider was chosen', async () => {
        serviceRequestsAPI.getByToken.mockResolvedValue({ data: { request: makeRequest({ status: 'awarded' }), bids: [makeBid({ status: 'awarded' })] } });
        renderTracking();
        await screen.findByText(/You selected Cool Air Co/);
        expect(screen.queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument();
    });

    it('says when the chosen provider cancelled and reopens the request', async () => {
        serviceRequestsAPI.getByToken
            .mockResolvedValueOnce({ data: { request: makeRequest({ status: 'provider_cancelled' }), bids: [makeBid({ status: 'awarded' })] } })
            .mockResolvedValue({ data: { request: makeRequest(), bids: [] } });
        serviceRequestsAPI.reopen.mockResolvedValue({});
        renderTracking();
        expect(await screen.findByText('Cool Air Co cancelled')).toBeInTheDocument();
        expect(screen.queryByText(/You selected/)).not.toBeInTheDocument();

        await userEvent.click(screen.getByRole('button', { name: 'Get new offers' }));
        expect(await screen.findByText('Waiting for offers')).toBeInTheDocument();
        expect(serviceRequestsAPI.reopen).toHaveBeenCalledWith('tok-123');
    });
});
