import React, { useEffect, useState, ReactNode } from 'react';
import { IonText, IonContent, IonButton } from '@ionic/react';
import { addOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import './EmptyListMessage.scss';

/**
 * The app's one empty state (presentation pass, slice 6.1; audit P2-1).
 *
 * The surfaces the screenshot audit listed (the recipes, receipts, planner
 * and history lists, the in-chart note, the Settings blocked-users and banks
 * sections, the sharing section and the dashboard cards) render this: an
 * optional glyph, a heading, an optional how-to line, a description, and an
 * optional action. Their ad-hoc treatments (icon + heading + body + button,
 * grey heading + body, bare grey paragraph, italic grey line) and the
 * dashboard card placeholder collapsed onto it; a few hand-rolled empty
 * states remain elsewhere (shopping lists, published lists, the budget
 * charts' no-data wall) and should use this when next touched.
 *
 * `inline` embeds it in normal flow (inside a card, a settings section, a
 * list region, a chart overlay); without it the message fills its own
 * `IonContent`, which is what a whole empty page wants.
 */
export interface EmptyListMessageAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** Shown on hover, and the reason when the action is disabled. */
  title?: string;
}

interface DelayedEmptyListMessageProps {
  listName: string;
  description?: ReactNode;
  showToolbarTip?: boolean;
  delay?: number;
  /** Custom title to override the default "No {listName} Found" */
  title?: string;
  /** Custom instructions to override "Click the + button above to create one." */
  userInstructions?: ReactNode;
  /** Ionicon glyph drawn above the heading. */
  icon?: string;
  /** A single call to action rendered after the description. */
  action?: EmptyListMessageAction;
  /** Render in normal flow instead of inside an `IonContent` of its own. */
  inline?: boolean;
  /** Hook for tests and specs; defaults to `empty-list-message`. */
  testId?: string;
  className?: string;
}

const DelayedEmptyListMessage: React.FC<DelayedEmptyListMessageProps> = ({
  listName,
  description,
  showToolbarTip = true,
  delay = 500,
  title,
  userInstructions,
  icon,
  action,
  inline = false,
  testId = 'empty-list-message',
  className,
}) => {
  const [showMessage, setShowMessage] = useState(false);

  useEffect(() => {
    if (delay === 0) {
      setShowMessage(true);
      return;
    }

    const timer = setTimeout(() => {
      setShowMessage(true);
    }, delay);

    return () => clearTimeout(timer);
  }, [delay]);

  if (!showMessage) return null;

  const body = (
    <IonText
      className={['empty-list-message', className].filter(Boolean).join(' ')}
      color="medium"
      data-testid={testId}
    >
      {icon && <Icon ionIcon={icon} className="empty-list-message__icon" />}
      <h2>{title ?? `No ${listName} Found`}</h2>
      {showToolbarTip && (
        <p>
          {userInstructions ?? (
            <>
              Click the
              <Icon ionIcon={addOutline} className="icon-sample" />
              button above to create one.
            </>
          )}
        </p>
      )}
      {description ? <p className="description">{description}</p> : null}
      {action && (
        <IonButton
          className="empty-list-message__action"
          onClick={action.onClick}
          disabled={action.disabled}
          title={action.title}
        >
          {action.label}
        </IonButton>
      )}
    </IonText>
  );

  return inline ? body : <IonContent>{body}</IonContent>;
};

export default DelayedEmptyListMessage;
