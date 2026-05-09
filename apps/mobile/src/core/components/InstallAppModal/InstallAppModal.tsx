import { IonButton, IonText } from '@ionic/react';
import { shareOutline } from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { Icon } from '@/core/components/Icon';
import './InstallAppModal.scss';

interface InstallAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  platform: 'ios' | 'android' | 'desktop';
  canPromptInstall: boolean;
  onInstallClick: () => Promise<boolean>;
}

export function InstallAppModal({
  isOpen,
  onClose,
  platform,
  canPromptInstall,
  onInstallClick,
}: InstallAppModalProps) {
  const handleInstallClick = async () => {
    const accepted = await onInstallClick();
    if (accepted) {
      onClose();
    }
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Install App"
      hideSave
      className="install-app-modal"
      useReadableFonts
    >
      <div className="install-app-content">
        {platform === 'ios' && <IOSInstructions />}
        {platform === 'android' && (
          <AndroidInstructions
            canPromptInstall={canPromptInstall}
            onInstallClick={handleInstallClick}
          />
        )}
        {platform === 'desktop' && (
          <DesktopInstructions
            canPromptInstall={canPromptInstall}
            onInstallClick={handleInstallClick}
          />
        )}
      </div>
    </StandardModalLayout>
  );
}

function IOSInstructions() {
  // Check if user is in Safari
  const userAgent = navigator.userAgent.toLowerCase();
  const isInSafari =
    /safari/.test(userAgent) && !/chrome|crios|fxios/.test(userAgent);

  return (
    <div className="instructions">
      <div className="benefit-banner">
        <p>
          Get an app icon on your home screen and enjoy a full-screen
          experience, just like apps from the App Store.
        </p>
      </div>

      <IonText>
        <h3>How to install</h3>
      </IonText>

      {!isInSafari && (
        <div className="warning-box">
          <IonText color="warning">
            <p>
              <strong>Open in Safari first</strong>
            </p>
            <p>
              On iPhone, apps can only be installed from Safari. Copy this URL
              and open it in Safari to continue.
            </p>
          </IonText>
        </div>
      )}

      {isInSafari && (
        <div className="steps">
          <div className="step">
            <div className="step-number">1</div>
            <div className="step-content">
              <p>
                Tap the <strong>Share</strong> button{' '}
                <Icon ionIcon={shareOutline} className="inline-icon" /> in the
                toolbar
              </p>
            </div>
          </div>

          <div className="step">
            <div className="step-number">2</div>
            <div className="step-content">
              <p>
                Scroll down and tap <strong>"Add to Home Screen"</strong>
              </p>
            </div>
          </div>

          <div className="step">
            <div className="step-number">3</div>
            <div className="step-content">
              <p>
                Tap <strong>"Add"</strong> in the top right
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface PromptInstructionsProps {
  canPromptInstall: boolean;
  onInstallClick: () => void;
}

function AndroidInstructions({
  canPromptInstall,
  onInstallClick,
}: PromptInstructionsProps) {
  return (
    <div className="instructions">
      <div className="benefit-banner">
        <p>
          Get an app icon on your home screen and enjoy a full-screen
          experience, just like apps from the Play Store.
        </p>
      </div>

      {canPromptInstall ? (
        <div className="install-prompt">
          <IonButton expand="block" onClick={onInstallClick}>
            Install App
          </IonButton>
          <p className="install-note">
            You may need to find the app in your app drawer and drag it to your
            home screen.
          </p>
        </div>
      ) : (
        <>
          <IonText>
            <h3>How to install</h3>
          </IonText>

          <div className="steps">
            <div className="step">
              <div className="step-number">1</div>
              <div className="step-content">
                <p>
                  Tap the <strong>menu</strong> button (three dots) in your
                  browser
                </p>
              </div>
            </div>

            <div className="step">
              <div className="step-number">2</div>
              <div className="step-content">
                <p>
                  Tap <strong>"Install app"</strong> or{' '}
                  <strong>"Add to Home screen"</strong>
                </p>
              </div>
            </div>

            <div className="step">
              <div className="step-number">3</div>
              <div className="step-content">
                <p>
                  Tap <strong>"Install"</strong> to confirm
                </p>
              </div>
            </div>

            <div className="step">
              <div className="step-number">4</div>
              <div className="step-content">
                <p>
                  Find the app in your <strong>app drawer</strong> and drag it
                  to your home screen
                </p>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function DesktopInstructions({
  canPromptInstall,
  onInstallClick,
}: PromptInstructionsProps) {
  const userAgent = navigator.userAgent.toLowerCase();
  const isFirefox = /firefox/.test(userAgent);
  const isSafari =
    /safari/.test(userAgent) && !/chrome|chromium|edg/.test(userAgent);

  return (
    <div className="instructions">
      <div className="benefit-banner">
        <p>
          Install Essential Budget as a desktop app. It launches from your
          dock or taskbar and runs in its own window, with no browser tabs or
          address bar.
        </p>
      </div>

      {canPromptInstall ? (
        <div className="install-prompt">
          <IonButton expand="block" onClick={onInstallClick}>
            Install App
          </IonButton>
          <p className="install-note">
            You can also click the install icon at the right edge of the
            address bar.
          </p>
        </div>
      ) : isFirefox ? (
        <>
          <IonText>
            <h3>Firefox doesn't install web apps on desktop</h3>
          </IonText>

          <p>
            Firefox does not support installing this site as a standalone app
            on desktop. Bookmark it or pin the tab for quick access. For a
            full app-window experience, open Essential Budget in Chrome,
            Edge, or another Chromium-based browser, then come back to this
            menu.
          </p>
        </>
      ) : isSafari ? (
        <>
          <IonText>
            <h3>How to install in Safari</h3>
          </IonText>

          <div className="steps">
            <div className="step">
              <div className="step-number">1</div>
              <div className="step-content">
                <p>
                  Open the <strong>File</strong> menu in the menu bar and
                  choose <strong>"Add to Dock"</strong>.
                </p>
              </div>
            </div>

            <div className="step">
              <div className="step-number">2</div>
              <div className="step-content">
                <p>
                  Confirm the app name and click <strong>"Add"</strong>.
                </p>
              </div>
            </div>
          </div>

          <p className="install-note">
            Available in Safari 17 and later. On older Safari, open Essential
            Budget in Chrome or Edge instead.
          </p>
        </>
      ) : (
        <>
          <IonText>
            <h3>How to install</h3>
          </IonText>

          <div className="steps">
            <div className="step">
              <div className="step-number">1</div>
              <div className="step-content">
                <p>
                  Look for the <strong>install icon</strong> at the right
                  edge of the address bar (a small computer with a down
                  arrow).
                </p>
              </div>
            </div>

            <div className="step">
              <div className="step-number">2</div>
              <div className="step-content">
                <p>
                  Click it, then click <strong>"Install"</strong> to confirm.
                </p>
              </div>
            </div>
          </div>

          <p className="install-note">
            If you don't see the icon, your browser may not support
            installing this site as an app. Chrome, Edge, and other
            Chromium-based browsers do.
          </p>
        </>
      )}
    </div>
  );
}
