import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';

import CredentialModal from './CredentialModal';
import CredentialReviewPanel from './CredentialReviewPanel';
import InsuranceCard from './InsuranceCard';
import ProviderBadge from './ProviderBadge';
import WorkerCredentials, { summaryState } from './WorkerCredentials';
import { FeedbackProvider } from './ui';
import { LanguageProvider } from '../context/LanguageContext';
import { adminAPI, credentialsAPI } from '../api/client';

jest.mock('../api/client', () => ({
    credentialsAPI: { getAll: jest.fn(), upload: jest.fn(), getFile: jest.fn(), delete: jest.fn() },
    adminAPI: {
        listCredentials: jest.fn(), getCredentialFile: jest.fn(), approveCredential: jest.fn(), rejectCredential: jest.fn(),
    },
}));

const show = (ui) => render(<LanguageProvider><FeedbackProvider>{ui}</FeedbackProvider></LanguageProvider>);
const worker = { id: 7, name: 'Dana' };
const doc = (overrides = {}) => ({
    id: 1, worker_id: 7, worker_name: 'Dana', organization_name: 'Acme', kind: 'license', trade: 'electrical',
    grade: 'qualified', number: '123', expires_on: '2099-01-31', status: 'pending', state: 'pending',
    created_at: '2026-12-28T10:00:00Z', ...overrides,
});
const pdf = () => new File(['%PDF-1.4'], 'license.pdf', { type: 'application/pdf' });

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('language', 'en');
    jest.clearAllMocks();
});

describe('CredentialModal', () => {
    it('sends an electrician licence with its type, number, date and file', async () => {
        credentialsAPI.upload.mockResolvedValue({});
        const onSaved = jest.fn();
        show(<CredentialModal worker={worker} defaultTrade="electrical" onSaved={onSaved} onClose={() => {}} />);

        await userEvent.selectOptions(screen.getByLabelText(/Licence type/), 'qualified');
        await userEvent.type(screen.getByLabelText(/^Number/), '123');
        fireEvent.change(screen.getByLabelText(/Valid until/), { target: { value: '2099-01-31' } });
        await userEvent.upload(screen.getByLabelText(/^File/), pdf());
        await userEvent.click(screen.getByRole('button', { name: 'Send for review' }));

        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        const sent = Object.fromEntries(credentialsAPI.upload.mock.calls[0][0].entries());
        expect(sent).toMatchObject({
            worker_id: '7', kind: 'license', trade: 'electrical', grade: 'qualified', number: '123', expires_on: '2099-01-31',
        });
        expect(sent.file.name).toBe('license.pdf');
    });

    it('explains what is missing and sends nothing', async () => {
        show(<CredentialModal worker={worker} defaultTrade="electrical" onSaved={() => {}} onClose={() => {}} />);
        await userEvent.click(screen.getByRole('button', { name: 'Send for review' }));

        expect(screen.getByText('Choose the licence type')).toBeInTheDocument();
        expect(screen.getByText('Enter the licence number')).toBeInTheDocument();
        expect(screen.getByText('Choose a file')).toBeInTheDocument();
        expect(credentialsAPI.upload).not.toHaveBeenCalled();
    });

    it('shows the server\'s reason and keeps the form open', async () => {
        credentialsAPI.upload.mockRejectedValue({ response: { status: 400, data: { code: 'file_type' } } });
        const onSaved = jest.fn();
        show(<CredentialModal worker={worker} defaultTrade="plumbing" onSaved={onSaved} onClose={() => {}} />);
        await userEvent.selectOptions(screen.getByLabelText('Document type'), 'diploma');
        await userEvent.upload(screen.getByLabelText(/^File/), pdf());
        await userEvent.click(screen.getByRole('button', { name: 'Send for review' }));

        expect(await screen.findByText('Only PDF, JPG, PNG or WebP files are accepted')).toBeInTheDocument();
        expect(onSaved).not.toHaveBeenCalled();
    });

    it('requires an expiry date for insurance', async () => {
        show(<CredentialModal onSaved={() => {}} onClose={() => {}} />);
        await userEvent.upload(screen.getByLabelText(/^File/), pdf());
        await userEvent.click(screen.getByRole('button', { name: 'Send for review' }));
        expect(screen.getByText('Enter the expiry date')).toBeInTheDocument();
        expect(credentialsAPI.upload).not.toHaveBeenCalled();
    });
});

describe('WorkerCredentials', () => {
    it('lists documents with their state and the rejection reason', async () => {
        show(<WorkerCredentials worker={worker} onChanged={() => {}}
            credentials={[doc({ status: 'rejected', state: 'rejected', reject_reason: 'Photo is blurry' })]} />);
        await userEvent.click(screen.getByRole('button', { name: /Licences and certificates \(1\)/ }));

        const row = screen.getByTestId('credential-1');
        expect(within(row).getByText('Rejected')).toBeInTheDocument();
        expect(within(row).getByText('Photo is blurry')).toBeInTheDocument();
        expect(within(row).getByText(/Valid until 31\/01\/2099/)).toBeInTheDocument();
    });

    it.each([
        ['nothing', [], undefined],
        ['an expired licence', [doc({ state: 'expired' })], 'expired'],
        ['an expired licence that was renewed', [doc({ state: 'expired' }), doc({ id: 2, state: 'valid' })], 'valid'],
        ['an expired licence and a valid diploma', [doc({ state: 'expired' }), doc({ id: 2, kind: 'diploma', state: 'valid' })], 'expired'],
    ])('summarizes %s', (_, credentials, expected) => {
        expect(summaryState(credentials)).toBe(expected);
    });
});

describe('InsuranceCard', () => {
    it('shows only the business insurance', async () => {
        credentialsAPI.getAll.mockResolvedValue({ data: { credentials: [
            doc(), doc({ id: 2, kind: 'insurance', worker_id: null, trade: undefined, grade: '', state: 'expiring' }),
        ] } });
        show(<InsuranceCard />);
        expect(await screen.findByTestId('credential-2')).toHaveTextContent('Expires soon');
        expect(screen.queryByTestId('credential-1')).not.toBeInTheDocument();
    });
});

describe('CredentialReviewPanel', () => {
    beforeEach(() => adminAPI.listCredentials.mockResolvedValue({ data: { credentials: [doc()] } }));

    it('approves after confirming', async () => {
        adminAPI.approveCredential.mockResolvedValue({});
        show(<CredentialReviewPanel />);
        await userEvent.click(within(await screen.findByTestId('review-1')).getByRole('button', { name: 'Approve' }));
        await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Approve' }));
        await waitFor(() => expect(adminAPI.approveCredential).toHaveBeenCalledWith(1));
        await waitFor(() => expect(adminAPI.listCredentials).toHaveBeenCalledTimes(2));
    });

    it('needs a reason to reject', async () => {
        adminAPI.rejectCredential.mockResolvedValue({});
        show(<CredentialReviewPanel />);
        const reject = async (reason) => {
            await userEvent.click(within(await screen.findByTestId('review-1')).getByRole('button', { name: 'Reject' }));
            const dialog = screen.getByRole('dialog');
            if (reason) await userEvent.type(within(dialog).getByRole('textbox'), reason);
            await userEvent.click(within(dialog).getByRole('button', { name: 'Reject' }));
        };
        await reject('');
        expect(await screen.findByText('Enter a reason')).toBeInTheDocument();
        expect(adminAPI.rejectCredential).not.toHaveBeenCalled();
        await reject('Blurry');
        await waitFor(() => expect(adminAPI.rejectCredential).toHaveBeenCalledWith(1, 'Blurry'));
    });
});

describe('ProviderBadge', () => {
    it('shows a label only for a known badge', () => {
        const { container } = show(<><ProviderBadge badge="licensed" /><ProviderBadge badge="" /><ProviderBadge /></>);
        expect(screen.getByText('Licensed electrician')).toBeInTheDocument();
        expect(container.querySelectorAll('span')).toHaveLength(1);
    });
});
