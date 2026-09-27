import React, { useCallback, useEffect, useRef } from 'react';
import {
  IonButton,
  IonContent,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonPage,
} from '@ionic/react';
import { Redirect, useLocation } from 'react-router-dom';
import {
  chatbubbleEllipsesOutline,
  chevronForwardOutline,
} from 'ionicons/icons';
import {
  SUPPORT_CATEGORY_LABELS,
  SupportCategorySchema,
  type SupportTicket,
} from '@my-eb-app/shared/schemas/support';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import { IconButton } from '@/core/components/IconButton';
import { useNavigation } from '@/core/hooks/useNavigation';
import { ROUTES, supportTicketPath } from '@/core/features/app/Routes';
import {
  formatTimeAgo,
  parseTimestamp,
} from '@/core/features/notifications/utils/notificationPresentation';
import TicketStatusChip from '../components/TicketStatusChip';
import { useSupportTickets } from '../hooks/useSupportTickets';
import { useSupportModal } from '../SupportModalContext';
import { SUPPORT_STRINGS } from '../supportStrings';
import './SupportPage.scss';

/**
 * `/user/support`: the caller's own messages (support modal A2, R9 / S6 /
 * S11).
 *
 * One `GET /tickets` on mount through `useSupportTickets` and one more after
 * a create - never a fetch per render and never a bootstrap context (AGENTS
 * rule 9). The page owns the "Send a message" button, so every entry point
 * that only navigates here (the hamburger item, the settings card) reaches
 * the form through one place.
 *
 * `?compose=<category>&route=<path>` opens the form on arrival with that
 * preset (R8) and the query is then replaced away, so going back to the list
 * does not reopen the form. An unknown category is ignored rather than sent.
 *
 * The status shows "Open" for a `pending` ticket here on purpose: the
 * list carries no messages, so it cannot know whether the newest one is
 * staff's, and the thread page (which does) is where "Waiting for you"
 * appears (representation decision 4).
 *
 * A row opens its ticket through ONE explicit control: the chevron
 * `IconButton` every entity list uses (`eb-list-row-chevron`, as on
 * Shopping Lists and Recipes). The row itself is not a button, and the
 * status beside the chevron is plain text (R016, bug batch L12): before, the
 * whole row was a button and the status an outlined chip, so the one thing
 * that looked tappable was the one thing that did nothing.
 */
const SupportPage: React.FC = () => {
  const { status, tickets, error, reload } = useSupportTickets();
  const support = useSupportModal();
  const { navigate, replace } = useNavigation();
  const location = useLocation();
  const composeHandled = useRef(false);

  const openCompose = useCallback(
    (
      options: { category?: SupportTicket['category']; route?: string } = {},
    ) => {
      support?.open({
        ...options,
        onCreated: () => {
          void reload();
        },
      });
    },
    [support, reload],
  );

  // R8's deep link into the form. Guarded by a ref, not by the query alone:
  // the query is cleared with a replace, and without the guard a re-render
  // that arrives before the replace lands would open the form twice.
  useEffect(() => {
    // Wait for the list read to settle before opening the form. On a 403 the
    // redirect below fires, so opening the form first would land the user
    // on home with a modal whose submit also 403s; on any other error the
    // form would be filled in and then fail to send.
    if (composeHandled.current || !support || status !== 'ready') return;
    const params = new URLSearchParams(location.search);
    const compose = params.get('compose');
    if (compose === null) return;
    composeHandled.current = true;
    const category = SupportCategorySchema.safeParse(compose);
    const route = params.get('route');
    openCompose({
      ...(category.success ? { category: category.data } : {}),
      ...(route ? { route } : {}),
    });
    replace(ROUTES.USER_SUPPORT);
  }, [location.search, support, status, openCompose, replace]);

  // A 403 from the support API is not a retryable load failure (R12).
  if (error?.isGateOff) return <Redirect to={ROUTES.HOME} />;
  return (
    <IonPage>
      <AppHeader featureName={SUPPORT_STRINGS.featureName} />
      <IonContent className="support-page">
        <div className="support-page__actions">
          <IonButton
            expand="block"
            data-testid="support-compose"
            onClick={() => openCompose()}
          >
            {SUPPORT_STRINGS.list.sendMessage}
          </IonButton>
        </div>

        {status === 'loading' && <DelayedSpinner delay={0} inline />}

        {status === 'error' && (
          <div className="support-page__error" data-testid="support-list-error">
            <IonNote color="danger">{SUPPORT_STRINGS.list.loadFailed}</IonNote>
            <IonButton
              size="small"
              fill="outline"
              data-testid="support-list-retry"
              onClick={() => void reload()}
            >
              {SUPPORT_STRINGS.list.retry}
            </IonButton>
          </div>
        )}

        {status === 'ready' && tickets.length === 0 && (
          <EmptyListMessage
            inline
            delay={0}
            listName={SUPPORT_STRINGS.featureName}
            title={SUPPORT_STRINGS.list.empty}
            showToolbarTip={false}
            icon={chatbubbleEllipsesOutline}
            testId="support-list-empty"
          />
        )}

        {status === 'ready' && tickets.length > 0 && (
          <IonList className="support-page__list eb-lined-list">
            {tickets.map((ticket) => (
              <IonItem
                key={ticket.id}
                lines="none"
                data-testid="support-ticket-row"
              >
                <IonLabel className="ion-text-wrap">
                  <h3 className="support-page__subject">{ticket.subject}</h3>
                  <p className="support-page__meta">
                    {SUPPORT_CATEGORY_LABELS[ticket.category]}
                  </p>
                  <IonNote className="support-page__updated">
                    {SUPPORT_STRINGS.list.updated(
                      formatTimeAgo(parseTimestamp(ticket.updatedAt)),
                    )}
                  </IonNote>
                </IonLabel>
                <TicketStatusChip status={ticket.status} slot="end" />
                <span slot="end">
                  <IconButton
                    ionIcon={chevronForwardOutline}
                    ariaLabel={SUPPORT_STRINGS.list.openTicket(ticket.subject)}
                    testId="support-ticket-open"
                    className="eb-list-row-chevron"
                    onClick={() => navigate(supportTicketPath(ticket.id))}
                  />
                </span>
              </IonItem>
            ))}
          </IonList>
        )}
      </IonContent>
    </IonPage>
  );
};

export default SupportPage;
