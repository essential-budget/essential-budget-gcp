import React from 'react';
import { Switch, Redirect, Route } from 'react-router-dom';
import { IonRouterOutlet } from '@ionic/react';
import { ROUTES } from '@/types/Routes';
import AccountPage from '@/pages/AccountPage';
import AppSettingsPage from '@/pages/AppSettingsPage';
import AboutPage from '@/pages/AboutPage';

const SettingsTabsContainer: React.FC = () => {
  return (
    <IonRouterOutlet>
      <Switch>
        <Route exact path={ROUTES.ACCOUNT} component={AccountPage} />
        <Route exact path={ROUTES.SETTINGS_APP} component={AppSettingsPage} />
        <Route exact path={ROUTES.ABOUT} component={AboutPage} />
        <Redirect exact from={ROUTES.SETTINGS_TABS} to={ROUTES.ACCOUNT} />
      </Switch>
    </IonRouterOutlet>
  );
};

export default SettingsTabsContainer;