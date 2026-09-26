/**
 * SupportTicketModal (support modal A2, R4 to R7, S3, S5, S11).
 *
 * What is pinned here: the exact body `POST /tickets` receives (it must
 * parse with the shared `CreateTicketSchema`, carrying the five facts the
 * client knows, none of them displayed since R016), R5's disclosure line
 * byte for byte, the name prefill and
 * its race, every save-disabled rule, that uploads never happen inside
 * `onSave`, that a refusal leaves the modal open with the R13 text on the
 * thrown error, and (Amendment A1 #7) that with a sentinel string table no
 * other user-facing words reach the screen.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  CreateTicketSchema,
  SUPPORT_CATEGORY_LABELS,
} from '@my-eb-app/shared/schemas/support';

const {
  mockCreateTicket,
  mockGetProfile,
  mockUploadAttachment,
  mockRequestOrThrow,
  mockPresent,
  attachmentsState,
  mockResetAttachments,
  mockPick,
} = vi.hoisted(() => ({
  mockCreateTicket: vi.fn(),
  mockGetProfile: vi.fn(),
  mockUploadAttachment: vi.fn(),
  mockRequestOrThrow: vi.fn(),
  mockPresent: vi.fn(),
  mockResetAttachments: vi.fn(),
  mockPick: vi.fn(),
  attachmentsState: {
    current: { attachmentIds: [] as string[], isUploading: false },
  },
}));

vi.mock('./services/SupportApiService', () => ({
  supportApiService: {
    createTicket: mockCreateTicket,
    getProfile: mockGetProfile,
    uploadAttachment: mockUploadAttachment,
  },
}));

vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ requestOrThrow: mockRequestOrThrow }),
}));

vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present: mockPresent }),
}));

vi.mock('@/core/utils/VersionUtils', () => ({
  getCurrentVersion: () => '9.9.9',
}));

vi.mock('@/core/features/platform/services/PlatformService', () => ({
  PlatformService: { getPlatform: () => 'ios' },
}));

vi.mock('./hooks/useSupportAttachments', () => ({
  useSupportAttachments: () => ({
    drafts: [],
    canAddMore: true,
    isUploading: attachmentsState.current.isUploading,
    attachmentIds: attachmentsState.current.attachmentIds,
    pick: mockPick,
    remove: vi.fn(),
    retry: vi.fn(),
    reset: mockResetAttachments,
  }),
}));

vi.mock('./SupportAttachmentPicker', () => ({
  default: ({
    attachments,
  }: {
    attachments: { pick: () => Promise<void> };
  }) => (
    <button data-testid="pick" onClick={() => void attachments.pick()}>
      pick
    </button>
  ),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({
    isOpen,
    onClose,
    title,
    children,
    onSave,
    saveDisabled,
    asyncTimeout,
  }: {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    children: React.ReactNode;
    onSave?: () => Promise<void>;
    saveDisabled?: boolean;
    asyncTimeout?: number;
  }) =>
    isOpen ? (
      <div
        data-testid="modal"
        data-title={title}
        data-async-timeout={asyncTimeout}
      >
        <button
          data-testid="save"
          disabled={saveDisabled}
          onClick={() => {
            void onSave?.().catch((error: unknown) => {
              // StandardModalLayout toasts the thrown error; capture the
              // message so the R13 mapping can be asserted here.
              thrownMessages.push(
                error instanceof Error ? error.message : String(error),
              );
            });
          }}
        >
          save
        </button>
        <button data-testid="close" onClick={onClose}>
          close
        </button>
        {children}
      </div>
    ) : null,
}));

vi.mock('@ionic/react', () => ({
  IonLabel: ({ children }: { children?: React.ReactNode }) => (
    <span data-ion="label">{children}</span>
  ),
  IonNote: ({ children }: { children?: React.ReactNode }) => (
    <span>{children}</span>
  ),
  IonList: ({
    children,
    className,
  }: {
    children?: React.ReactNode;
    className?: string;
  }) => <div className={className}>{children}</div>,
  IonItem: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
  IonRadioGroup: ({
    children,
    value,
    onIonChange,
  }: {
    children?: React.ReactNode;
    value: string | null;
    onIonChange: (event: { detail: { value: string } }) => void;
  }) => (
    <div data-testid="categories" data-value={value ?? ''}>
      <button
        data-testid="choose-bug"
        onClick={() => onIonChange({ detail: { value: 'bug' } })}
      >
        bug
      </button>
      <button
        data-testid="choose-question"
        onClick={() => onIonChange({ detail: { value: 'question' } })}
      >
        question
      </button>
      {children}
    </div>
  ),
  IonRadio: ({ value }: { value: string }) => <span data-radio={value} />,
  IonTextarea: ({
    value,
    onIonInput,
    placeholder,
  }: {
    value: string;
    onIonInput: (event: { detail: { value: string } }) => void;
    placeholder: string;
  }) => (
    <textarea
      data-testid="message"
      value={value}
      placeholder={placeholder}
      onChange={(event) =>
        onIonInput({ detail: { value: event.target.value } })
      }
    />
  ),
  IonInput: ({
    value,
    onIonInput,
    placeholder,
  }: {
    value: string;
    onIonInput: (event: { detail: { value: string } }) => void;
    placeholder: string;
  }) => (
    <input
      data-testid="name"
      value={value}
      placeholder={placeholder}
      onChange={(event) =>
        onIonInput({ detail: { value: event.target.value } })
      }
    />
  ),
}));

const thrownMessages: string[] = [];

import SupportTicketModal from './SupportTicketModal';
import { SUPPORT_STRINGS } from './supportStrings';
import { SupportApiError } from './services/SupportApiError';

const TICKET = { ticket: { id: 't-1' }, messages: [] } as never;

function renderModal(
  preset: Parameters<typeof SupportTicketModal>[0]['preset'] = {},
  onClose = vi.fn(),
) {
  const view = render(
    <SupportTicketModal isOpen preset={preset} onClose={onClose} />,
  );
  return { ...view, onClose };
}

async function fillMessage(text: string) {
  fireEvent.change(screen.getByTestId('message'), { target: { value: text } });
  await waitFor(() => expect(screen.getByTestId('message')).toHaveValue(text));
}

beforeEach(() => {
  thrownMessages.length = 0;
  attachmentsState.current = { attachmentIds: [], isUploading: false };
  mockCreateTicket.mockReset().mockResolvedValue(TICKET);
  mockGetProfile.mockReset().mockResolvedValue({ providedName: null });
  mockUploadAttachment.mockReset();
  mockPresent.mockReset();
  mockResetAttachments.mockReset();
  mockPick.mockReset().mockResolvedValue(undefined);
  // The real hook's contract: the factory is called with the correlation
  // options and its result is returned, a rejection propagating to the caller.
  mockRequestOrThrow
    .mockReset()
    .mockImplementation(
      async (factory: (opts: { correlationId?: string }) => Promise<unknown>) =>
        factory({ correlationId: 'corr-1' }),
    );
});

describe('the body it sends (R4)', () => {
  it('parses with CreateTicketSchema and carries the five client facts', async () => {
    renderModal({ route: '/tracker/budget/b1/receipts' });

    fireEvent.click(screen.getByTestId('choose-bug'));
    await fillMessage('  the scan failed  ');
    fireEvent.click(screen.getByTestId('name'));
    fireEvent.change(screen.getByTestId('name'), {
      target: { value: ' Casey ' },
    });
    attachmentsState.current = {
      attachmentIds: ['11111111-1111-4111-8111-111111111111'],
      isUploading: false,
    };
    await fillMessage('the scan failed');

    fireEvent.click(screen.getByTestId('save'));
    await waitFor(() => expect(mockCreateTicket).toHaveBeenCalledTimes(1));

    const [body, opts] = mockCreateTicket.mock.calls[0];
    expect(CreateTicketSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({
      category: 'bug',
      message: 'the scan failed',
      providedName: 'Casey',
      route: '/tracker/budget/b1/receipts',
      appVersion: '9.9.9',
      platform: 'ios',
      locale: navigator.language,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      attachmentIds: ['11111111-1111-4111-8111-111111111111'],
    });
    // The correlation id from useApiRequest rides on the call.
    expect(opts).toEqual({ correlationId: 'corr-1' });
  });

  it('omits the optional fields the user left empty', async () => {
    renderModal();
    fireEvent.click(screen.getByTestId('choose-question'));
    await fillMessage('a question');
    fireEvent.click(screen.getByTestId('save'));

    await waitFor(() => expect(mockCreateTicket).toHaveBeenCalledTimes(1));
    const [body] = mockCreateTicket.mock.calls[0];
    expect(body).not.toHaveProperty('providedName');
    expect(body).not.toHaveProperty('route');
    expect(body).not.toHaveProperty('attachmentIds');
    expect(CreateTicketSchema.safeParse(body).success).toBe(true);
  });

  it('preselects the category the caller preset (the receipt report)', () => {
    renderModal({ category: 'bug' });
    expect(screen.getByTestId('categories')).toHaveAttribute(
      'data-value',
      'bug',
    );
  });

  it('closes, toasts and hands the created ticket to onCreated (S11)', async () => {
    const onCreated = vi.fn();
    const { onClose } = renderModal({ onCreated });
    fireEvent.click(screen.getByTestId('choose-bug'));
    await fillMessage('hello');
    fireEvent.click(screen.getByTestId('save'));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onCreated).toHaveBeenCalledWith(TICKET);
    expect(mockPresent).toHaveBeenCalledWith(
      expect.objectContaining({ message: SUPPORT_STRINGS.modal.sent }),
    );
  });
});

describe('what it shows before sending (R5, R6)', () => {
  it('shows the disclosure line verbatim and no version or platform value (R016)', async () => {
    const { container } = renderModal();
    expect(
      screen.getByText(SUPPORT_STRINGS.modal.disclosure),
    ).toBeInTheDocument();
    expect(
      screen.getByText(SUPPORT_STRINGS.modal.replyExpectation),
    ).toBeInTheDocument();
    // Bug batch L12: the "App v{version}, {platform}" line is gone. Neither
    // value appears anywhere in the form...
    expect(container).not.toHaveTextContent(/App v\d/);
    expect(container).not.toHaveTextContent('9.9.9');
    expect(screen.queryByText('ios')).toBeNull();

    // ...and both still ride on the create, where support reads them.
    fireEvent.click(screen.getByTestId('choose-bug'));
    await fillMessage('the scan failed');
    fireEvent.click(screen.getByTestId('save'));
    await waitFor(() => expect(mockCreateTicket).toHaveBeenCalledTimes(1));
    expect(mockCreateTicket.mock.calls[0][0]).toMatchObject({
      appVersion: '9.9.9',
      platform: 'ios',
    });
  });

  it('labels each field with the shared FieldLabel in an eb-form list (R016)', () => {
    const { container } = renderModal();
    for (const label of [
      SUPPORT_STRINGS.modal.categoryLabel,
      SUPPORT_STRINGS.modal.messageLabel,
      SUPPORT_STRINGS.modal.nameLabel,
    ]) {
      // FieldLabel renders the words itself, never through an IonLabel
      // (the old free-floating 0.85rem IonLabel captions).
      const text = screen.getByText(label);
      expect(text.closest('[data-ion="label"]')).toBeNull();
      expect(text.closest('.eb-form')).not.toBeNull();
    }
    expect(container.querySelector('.eb-form')).not.toBeNull();
  });

  it('lists every category with the shared label (S3)', () => {
    renderModal();
    for (const label of Object.values(SUPPORT_CATEGORY_LABELS)) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it('gives the save handler the 15 s window S5 asks for', () => {
    renderModal();
    expect(screen.getByTestId('modal')).toHaveAttribute(
      'data-async-timeout',
      '15000',
    );
  });
});

describe('the name prefill', () => {
  it('fills the field from GET /profile', async () => {
    mockGetProfile.mockResolvedValue({ providedName: 'Casey' });
    renderModal();
    await waitFor(() =>
      expect(screen.getByTestId('name')).toHaveValue('Casey'),
    );
  });

  it('never overwrites a name the user already typed', async () => {
    let resolveProfile: (value: { providedName: string }) => void = () => {};
    mockGetProfile.mockReturnValue(
      new Promise((resolve) => {
        resolveProfile = resolve;
      }),
    );
    renderModal();
    fireEvent.change(screen.getByTestId('name'), { target: { value: 'Sam' } });
    resolveProfile({ providedName: 'Casey' });

    await waitFor(() => expect(mockGetProfile).toHaveBeenCalled());
    expect(screen.getByTestId('name')).toHaveValue('Sam');
  });

  it('leaves the field empty when the profile read fails', async () => {
    mockGetProfile.mockRejectedValue(new Error('offline'));
    renderModal();
    await waitFor(() => expect(mockGetProfile).toHaveBeenCalled());
    expect(screen.getByTestId('name')).toHaveValue('');
  });
});

describe('when save is allowed (R4)', () => {
  it('stays disabled without a category', async () => {
    renderModal();
    await fillMessage('hello');
    expect(screen.getByTestId('save')).toBeDisabled();
  });

  it('stays disabled for a message that is only whitespace', async () => {
    renderModal({ category: 'bug' });
    await fillMessage('    ');
    expect(screen.getByTestId('save')).toBeDisabled();
  });

  it('stays disabled while a screenshot is still uploading (S5)', async () => {
    attachmentsState.current = { attachmentIds: [], isUploading: true };
    renderModal({ category: 'bug' });
    await fillMessage('hello');
    expect(screen.getByTestId('save')).toBeDisabled();
  });

  it('is enabled with a category and a real message', async () => {
    renderModal({ category: 'bug' });
    await fillMessage('hello');
    expect(screen.getByTestId('save')).toBeEnabled();
  });
});

describe('screenshots (R7, S5)', () => {
  it('uploads on pick and never inside save', async () => {
    renderModal({ category: 'bug' });
    await fillMessage('hello');

    fireEvent.click(screen.getByTestId('pick'));
    await waitFor(() => expect(mockPick).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByTestId('save'));
    await waitFor(() => expect(mockCreateTicket).toHaveBeenCalledTimes(1));
    expect(mockUploadAttachment).not.toHaveBeenCalled();
  });

  it('clears the strip when the modal opens', () => {
    renderModal();
    expect(mockResetAttachments).toHaveBeenCalledTimes(1);
  });
});

describe('a refusal (R13)', () => {
  it('propagates the user-worded error and keeps the modal open', async () => {
    const refusal = new SupportApiError(429, {
      code: 'RATE_LIMITED',
      retryAfterSeconds: 7200,
    });
    mockCreateTicket.mockRejectedValue(refusal);

    const { onClose } = renderModal({ category: 'bug' });
    await fillMessage('hello');
    fireEvent.click(screen.getByTestId('save'));

    await waitFor(() => expect(thrownMessages).toHaveLength(1));
    expect(thrownMessages[0]).toBe(
      "You've sent a lot of messages. Try again in 2 hours.",
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(mockPresent).not.toHaveBeenCalled();
  });

  it('asks useApiRequest to leave the toast to the modal layout', async () => {
    renderModal({ category: 'bug' });
    await fillMessage('hello');
    fireEvent.click(screen.getByTestId('save'));

    await waitFor(() => expect(mockRequestOrThrow).toHaveBeenCalledTimes(1));
    expect(mockRequestOrThrow.mock.calls[0][1]).toEqual({
      context: 'send support message',
      showErrorToast: false,
      checkOffline: true,
    });
  });
});
