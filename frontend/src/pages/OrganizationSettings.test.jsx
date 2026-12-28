import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom';

import OrganizationSettings from './OrganizationSettings';
import { AuthProvider } from '../context/AuthContext';
import { LanguageProvider } from '../context/LanguageContext';
import { authAPI, credentialsAPI, organizationAPI } from '../api/client';

jest.mock('../api/client', () => ({
    authAPI: { getCurrentUser: jest.fn() },
    credentialsAPI: { getAll: jest.fn() },
    organizationAPI: { updateServiceArea: jest.fn(), updateServiceOffer: jest.fn() },
}));
jest.mock('../hooks/useGoogleMapsKey', () => () => '');

const organization = {
    id: 1, name: 'Acme', latitude: 32.08, longitude: 34.78, address: 'Herzl 1', formatted_address: 'Herzl 1, Tel Aviv',
    service_radius_km: 30, visit_fee: 150, repair_estimate_min: 300, repair_estimate_max: 800,
};

const renderSettings = async () => {
    render(<MemoryRouter><AuthProvider><LanguageProvider><OrganizationSettings /></LanguageProvider></AuthProvider></MemoryRouter>);
    await waitFor(() => expect(screen.getByLabelText('Visit fee (₪)')).toHaveValue(150));
};

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('language', 'en');
    localStorage.setItem('token', 'tok');
    jest.clearAllMocks();
    authAPI.getCurrentUser.mockResolvedValue({ data: { user: { id: 1 }, organization } });
    credentialsAPI.getAll.mockResolvedValue({ data: { credentials: [] } });
    organizationAPI.updateServiceArea.mockResolvedValue({});
    organizationAPI.updateServiceOffer.mockResolvedValue({});
});

describe('OrganizationSettings', () => {
    it('keeps the other saved prices when only one is changed', async () => {
        await renderSettings();
        const fee = screen.getByLabelText('Visit fee (₪)');
        await userEvent.clear(fee);
        await userEvent.type(fee, '180');
        await userEvent.click(screen.getByRole('button', { name: 'Save pricing' }));

        await waitFor(() => expect(organizationAPI.updateServiceOffer).toHaveBeenCalledWith({
            visit_fee: 180, repair_estimate_min: 300, repair_estimate_max: 800,
        }));
    });

    it('changes the radius without picking the address again', async () => {
        await renderSettings();
        const radius = screen.getByLabelText('Service radius (km)');
        expect(radius).toHaveValue(30);
        await userEvent.clear(radius);
        await userEvent.type(radius, '45');
        await userEvent.click(screen.getByRole('button', { name: 'Save service area' }));

        await waitFor(() => expect(organizationAPI.updateServiceArea).toHaveBeenCalledWith(expect.objectContaining({
            latitude: 32.08, longitude: 34.78, address: 'Herzl 1', formatted_address: 'Herzl 1, Tel Aviv', service_radius_km: 45,
        })));
    });

    it('rejects a maximum below the minimum', async () => {
        await renderSettings();
        const max = screen.getByLabelText('Highest repair price (₪)');
        await userEvent.clear(max);
        await userEvent.type(max, '100');
        await userEvent.click(screen.getByRole('button', { name: 'Save pricing' }));

        expect(await screen.findByText('Must be at least the minimum')).toBeInTheDocument();
        expect(organizationAPI.updateServiceOffer).not.toHaveBeenCalled();
    });
});
