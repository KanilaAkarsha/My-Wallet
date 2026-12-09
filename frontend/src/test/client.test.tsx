import { StrictMode } from 'react';
import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { Money, MoneyInput, Progress } from '@/components/ui/primitives';
import { fmtMoney, chartNum, formatMoneyInput } from '@/lib/utils';
import { ForgotPage, GoogleDonePage, LoginPage, RegisterPage } from '@/pages/auth';
import { useUI } from '@/store/ui';
import { createRecoveryKeyMaterial, createVaultKeyMaterial, decryptVaultPayload, encryptVaultPayload, rewrapForPassword, unlockWithPassword, unlockWithRecoveryKey } from '@/lib/vaultCrypto';
import { api, setCsrf } from '@/lib/api';
import { AccountDetail, AccountsPage } from '@/pages/Accounts';
import { DebtsPage } from '@/pages/Planning';
import { BillsPage } from '@/pages/Schedules';

describe('CSRF token rotation', () => {
  it('uses the replacement token returned after password-change session rotation', async () => {
    const requestHeaders: Headers[] = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestHeaders.push(new Headers(init?.headers));
      return new Response(JSON.stringify({ csrfToken: 'rotated-csrf-token' }), { status: 200 });
    }) as typeof fetch;
    setCsrf('old-csrf-token');
    await api('POST', '/auth/change-password', {});
    await api('POST', '/auth/sessions/revoke-others', {});
    expect(requestHeaders[0]?.get('X-CSRF-Token')).toBe('old-csrf-token');
    expect(requestHeaders[1]?.get('X-CSRF-Token')).toBe('rotated-csrf-token');
  });
  it('refreshes a stale token and retries the rejected write once', async () => {
    const requestHeaders: Array<{ url: string; headers: Headers }> = [];
    let writeAttempts = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      requestHeaders.push({ url, headers });
      if (url.endsWith('/auth/csrf/refresh')) return new Response(JSON.stringify({ csrfToken: 'fresh-csrf-token' }), { status: 200 });
      if (url.endsWith('/billing/trial') && ++writeAttempts === 1) {
        return new Response(JSON.stringify({ error: { code: 'FORBIDDEN', message: 'Invalid CSRF token' } }), { status: 403 });
      }
      return new Response(JSON.stringify({ planCode: 'plus' }), { status: 201 });
    }) as typeof fetch;
    setCsrf('stale-csrf-token');
    await api('POST', '/billing/trial', { planCode: 'plus' });
    expect(requestHeaders.filter(({ url }) => url.endsWith('/billing/trial'))).toHaveLength(2);
    expect(requestHeaders.find(({ url }) => url.endsWith('/auth/csrf/refresh'))?.headers.has('X-CSRF-Token')).toBe(false);
    expect(requestHeaders.filter(({ url }) => url.endsWith('/billing/trial')).map(({ headers }) => headers.get('X-CSRF-Token'))).toEqual(['stale-csrf-token', 'fresh-csrf-token']);
  });
});

describe('fmtMoney', () => {
  it('groups thousands and pads decimals without float maths', () => {
    expect(fmtMoney('1250.5')).toBe('Rs 1,250.50');
    expect(fmtMoney('-9999999999999.99')).toBe('-Rs 9,999,999,999,999.99');
    expect(fmtMoney('0')).toBe('Rs 0.00');
    expect(fmtMoney(null)).toBe('—');
  });
  it('masks when hidden', () => expect(fmtMoney('100', 'LKR', { hidden: true })).toBe('••••••'));
  it('chartNum is presentation only', () => expect(chartNum('12.5')).toBe(12.5));
});

describe('MoneyInput', () => {
  it('groups thousands while keeping the controlled amount ungrouped', async () => {
    function Harness() {
      const [amount, setAmount] = useState('');
      return <><MoneyInput aria-label="Amount" value={amount} onChange={setAmount} /><output>{amount}</output></>;
    }

    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByRole('textbox', { name: 'Amount' });
    await user.type(input, '1234567.89');
    expect(input).toHaveValue('1,234,567.89');
    expect(screen.getByText('1234567.89')).toBeInTheDocument();
  });
  it('groups negative values and retains incomplete decimals', () => {
    expect(formatMoneyInput('-1234567.')).toBe('-1,234,567.');
  });
});

describe('Money + balance hide toggle', () => {
  beforeEach(() => useUI.setState({ hideBalances: false }));
  it('hides and reveals', () => {
    const { rerender } = render(<Money value="500" />);
    expect(screen.getByText('Rs 500.00')).toBeInTheDocument();
    useUI.setState({ hideBalances: true });
    rerender(<Money value="500" />);
    expect(screen.getByText('••••••')).toBeInTheDocument();
  });
  it('non-sensitive values stay visible', () => {
    useUI.setState({ hideBalances: true });
    render(<Money value="5" sensitive={false} />);
    expect(screen.getByText('Rs 5.00')).toBeInTheDocument();
  });
});

describe('Progress', () => {
  it('clamps to 0-100 and is accessible', () => {
    render(<Progress value={250} />);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
  });
});

describe('auth forms validate before calling the API', () => {
  it('shows forgot-password delivery errors instead of claiming success', async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: { code: 'EMAIL_NOT_CONFIGURED', message: 'Email delivery is not configured.' } }), { status: 503 })) as typeof fetch;
    render(<MemoryRouter><ForgotPage /></MemoryRouter>);
    await userEvent.type(screen.getByLabelText('Email'), 'a@b.co');
    await userEvent.click(screen.getByRole('button', { name: /send reset link/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email delivery is not configured.');
    expect(screen.queryByText(/reset link is on its way/i)).not.toBeInTheDocument();
  });
  it('shows the generic confirmation after the reset request succeeds', async () => {
    globalThis.fetch = (async () => new Response('{}', { status: 202 })) as typeof fetch;
    render(<MemoryRouter><ForgotPage /></MemoryRouter>);
    await userEvent.type(screen.getByLabelText('Email'), 'a@b.co');
    await userEvent.click(screen.getByRole('button', { name: /send reset link/i }));
    expect(await screen.findByText(/if an account exists for that email/i)).toBeInTheDocument();
  });
  it('login shows field errors', async () => {
    render(<MemoryRouter><LoginPage /></MemoryRouter>);
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByText('Enter a valid email')).toBeInTheDocument();
    expect(screen.getByText('Enter your password')).toBeInTheDocument();
  });
  it('register enforces 12-char password and matching confirmation', async () => {
    render(<MemoryRouter><RegisterPage /></MemoryRouter>);
    await userEvent.type(screen.getByLabelText('Name'), 'Ann');
    await userEvent.type(screen.getByLabelText('Email'), 'a@b.co');
    await userEvent.type(screen.getByLabelText(/^Password/), 'short');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'other');
    await userEvent.click(screen.getByRole('button', { name: /create account/i }));
    expect(await screen.findByText('Use at least 12 characters')).toBeInTheDocument();
  });
});

describe('end-to-end vault cryptography', () => {
  it('encrypts payloads and unlocks the data key by password or recovery key', async () => {
    const material = await createVaultKeyMaterial('correct horse battery staple', 'user-123');
    const encrypted = await encryptVaultPayload('private finance data', material.key, 'user-123');
    expect(encrypted).not.toContain('private finance data');
    const byPassword = await unlockWithPassword(material.passwordWrap, 'correct horse battery staple', 'user-123');
    const byRecovery = await unlockWithRecoveryKey(material.recoveryWrap, material.recoveryKey, 'user-123');
    await expect(decryptVaultPayload(encrypted, byPassword, 'user-123')).resolves.toBe('private finance data');
    await expect(decryptVaultPayload(encrypted, byRecovery, 'user-123')).resolves.toBe('private finance data');
    await expect(unlockWithPassword(material.passwordWrap, 'wrong password', 'user-123')).rejects.toThrow();
    await expect(decryptVaultPayload(encrypted, byPassword, 'another-user')).rejects.toThrow();
    const newWrap = await rewrapForPassword(material.key, 'new account password', 'user-123');
    const rewrappedKey = await unlockWithPassword(newWrap, 'new account password', 'user-123');
    await expect(decryptVaultPayload(encrypted, rewrappedKey, 'user-123')).resolves.toBe('private finance data');
    const recovery = await createRecoveryKeyMaterial(material.key, 'user-123');
    const rotatedKey = await unlockWithRecoveryKey(recovery.recoveryWrap, recovery.recoveryKey, 'user-123');
    await expect(decryptVaultPayload(encrypted, rotatedKey, 'user-123')).resolves.toBe('private finance data');
  });
});

describe('Google sign-in button', () => {
  const mockProviders = (google: boolean) => { globalThis.fetch = (async () => new Response(JSON.stringify({ google }), { status: 200 })) as typeof fetch; };
  it('is shown only when the server has Google configured', async () => {
    mockProviders(true);
    const { unmount } = render(<MemoryRouter><LoginPage /></MemoryRouter>);
    const link = await screen.findByRole('link', { name: /continue with google/i });
    expect(link).toHaveAttribute('href', '/api/v1/auth/google');
    unmount();
    mockProviders(false);
    render(<MemoryRouter><LoginPage /></MemoryRouter>);
    await screen.findByRole('button', { name: /sign in/i });
    expect(screen.queryByRole('link', { name: /continue with google/i })).not.toBeInTheDocument();
  });
  it('explains a Google failure from the redirect query string', async () => {
    mockProviders(false);
    render(<MemoryRouter initialEntries={['/login?error=google_two_factor']}><LoginPage /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent(/two-factor/i);
  });
  it('only performs the one-time CSRF handoff once under StrictMode', async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/auth/csrf')) return new Response(JSON.stringify({ csrfToken: 'oauth-csrf-token' }), { status: 200 });
      if (url.endsWith('/auth/me')) return new Response(JSON.stringify({ id: 'user-1', vaultEnabled: false }), { status: 200 });
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    render(<StrictMode><MemoryRouter><GoogleDonePage /></MemoryRouter></StrictMode>);
    await screen.findByText('One moment.');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.filter((url) => url.endsWith('/auth/csrf'))).toHaveLength(1);
    expect(calls.filter((url) => url.endsWith('/auth/me'))).toHaveLength(1);
  });
});

describe('account creation', () => {
  it('opens the form and submits a valid account from the Accounts page', async () => {
    const calls: Array<{ method: string; body: string | undefined }> = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ method, body: typeof init?.body === 'string' ? init.body : undefined });
      if (method === 'POST') {
        return new Response(JSON.stringify({ id: 'account-1', name: 'Daily bank', type: 'bank', currency: 'LKR', balance: '0.00', status: 'active' }), { status: 201 });
      }
      return new Response(JSON.stringify({ accounts: [], totals: [] }), { status: 200 });
    }) as typeof fetch;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><AccountsPage /></MemoryRouter></QueryClientProvider>);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add account' }));
    expect(await screen.findByRole('heading', { name: 'Add account' })).toBeInTheDocument();
    expect(screen.getByRole('combobox')).toHaveTextContent('Bank account');
    await user.type(screen.getByPlaceholderText('e.g. Commercial Bank'), 'Daily bank');
    await user.type(screen.getByRole('textbox', { name: /Description/ }), 'Everyday spending');
    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'Cash in hand' }));
    expect(screen.getByRole('combobox')).toHaveTextContent('Cash in hand');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST')).toBe(true));
    expect(screen.queryByRole('heading', { name: 'Add account' })).not.toBeInTheDocument();
    const post = calls.find((call) => call.method === 'POST');
    expect(post).toBeDefined();
    expect(JSON.parse(post!.body!)).toMatchObject({ name: 'Daily bank', type: 'cash', openingBalance: '0', notes: 'Everyday spending' });
    client.clear();
  });

  it('updates account details and description after creation', async () => {
    const calls: Array<{ method: string; url: string; body: string | undefined }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const url = String(input);
      calls.push({ method, url, body: typeof init?.body === 'string' ? init.body : undefined });
      if (url.endsWith('/accounts/account-1')) {
        return new Response(JSON.stringify({ id: 'account-1', name: 'Old name', type: 'bank', currency: 'LKR', balance: '0.00', openingBalance: '0.00', notes: null, status: 'active' }), { status: 200 });
      }
      if (url.includes('/transactions')) return new Response(JSON.stringify({ items: [] }), { status: 200 });
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/accounts/account-1']}><Routes><Route path="/accounts/:id" element={<AccountDetail />} /></Routes></MemoryRouter></QueryClientProvider>);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Edit account' }));
    await user.clear(screen.getByRole('textbox', { name: 'Name' }));
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Updated name');
    await user.type(screen.getByRole('textbox', { name: /Description/ }), 'Updated note');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'PATCH')).toBe(true));
    const patch = calls.find((call) => call.method === 'PATCH');
    expect(JSON.parse(patch!.body!)).toMatchObject({ name: 'Updated name', type: 'bank', notes: 'Updated note' });
    client.clear();
  });

  it('creates a credit card account with its credit limit', async () => {
    let postBody: Record<string, unknown> | undefined;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST' && typeof init.body === 'string') postBody = JSON.parse(init.body);
      return new Response(JSON.stringify({ accounts: [], totals: [] }), { status: 200 });
    }) as typeof fetch;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><AccountsPage /></MemoryRouter></QueryClientProvider>);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add account' }));
    await user.type(screen.getByPlaceholderText('e.g. Commercial Bank'), 'Travel card');
    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'Credit card' }));
    await user.type(screen.getByRole('textbox', { name: 'Credit limit' }), '5000');
    expect(screen.queryByRole('textbox', { name: /Opening balance|Current balance/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(postBody).toMatchObject({ name: 'Travel card', type: 'credit_card', creditLimit: '5000' }));
    expect(postBody).not.toHaveProperty('openingBalance');
    client.clear();
  });

  it('creates a card installment with a due date and linked card', async () => {
    let postBody: Record<string, unknown> | undefined;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST' && typeof init.body === 'string') postBody = JSON.parse(init.body);
      if (url.endsWith('/debts')) return new Response(JSON.stringify({ debts: [] }), { status: 200 });
      if (url.endsWith('/accounts')) return new Response(JSON.stringify({ accounts: [{ id: 'card-1', name: 'Travel card', type: 'credit_card', currency: 'LKR', status: 'active' }] }), { status: 200 });
      return new Response(JSON.stringify({ debts: [] }), { status: 200 });
    }) as typeof fetch;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><DebtsPage /></MemoryRouter></QueryClientProvider>);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add debt' }));
    await user.click(screen.getByRole('combobox', { name: 'Debt type' }));
    await user.click(await screen.findByRole('option', { name: 'Installment plan' }));
    await user.type(screen.getByRole('textbox', { name: 'Person / lender' }), 'Laptop purchase');
    await user.type(screen.getByRole('textbox', { name: 'Amount' }), '1200');
    await user.type(screen.getByLabelText('Next payment due'), '2026-12-20');
    await user.click(screen.getByRole('combobox', { name: 'Installment credit card' }));
    await user.click(await screen.findByRole('option', { name: /Travel card/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(postBody).toMatchObject({ kind: 'installment', counterparty: 'Laptop purchase', principal: '1200', creditCardAccountId: 'card-1', paymentFrequency: 'monthly' }));
    expect(postBody?.dueDate).toContain('2026-12-20');
    client.clear();
  });

  it('creates a reminder for a credit card bill', async () => {
    let postBody: Record<string, unknown> | undefined;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST' && typeof init.body === 'string') postBody = JSON.parse(init.body);
      if (url.endsWith('/bills')) return new Response(JSON.stringify({ bills: [] }), { status: 200 });
      if (url.endsWith('/accounts')) return new Response(JSON.stringify({ accounts: [{ id: 'card-1', name: 'Travel card', type: 'credit_card', currency: 'LKR', status: 'active' }] }), { status: 200 });
      return new Response(JSON.stringify({ bills: [] }), { status: 200 });
    }) as typeof fetch;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><BillsPage /></MemoryRouter></QueryClientProvider>);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add bill' }));
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Travel card statement');
    await user.type(screen.getByRole('textbox', { name: 'Expected amount' }), '400');
    await user.click(screen.getByRole('combobox', { name: 'Credit card bill account' }));
    await user.click(await screen.findByRole('option', { name: /Travel card/ }));
    await user.click(screen.getByRole('button', { name: 'Save bill' }));
    await waitFor(() => expect(postBody).toMatchObject({ name: 'Travel card statement', expectedAmount: '400', creditCardAccountId: 'card-1', reminderDaysBefore: [3] }));
    client.clear();
  });
});

describe('fmtMoney accepts every shape the API sends', () => {
  it('multi-currency arrays pick the requested currency', () => {
    const v = [{ currency: 'USD', amount: '5.00' }, { currency: 'LKR', amount: '1250.5' }];
    expect(fmtMoney(v, 'LKR')).toBe('Rs 1,250.50');
    expect(fmtMoney(v, 'USD')).toBe('USD 5.00');
    expect(fmtMoney([], 'LKR')).toBe('Rs 0.00');
  });
  it('never throws on unexpected values', () => {
    for (const bad of [{}, { amount: 5 }, true, undefined, null, [{ currency: 'LKR' }]]) expect(() => fmtMoney(bad)).not.toThrow();
    expect(fmtMoney({})).toBe('—');
  });
  it('Money renders an array value', () => {
    useUI.setState({ hideBalances: false });
    render(<Money value={[{ currency: 'LKR', amount: '10' }]} />);
    expect(screen.getByText('Rs 10.00')).toBeInTheDocument();
  });
});
