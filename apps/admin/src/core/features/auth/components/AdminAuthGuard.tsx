import React from 'react';
import { Route, Redirect, RouteProps } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

export interface AdminAuthGuardProps
  extends Omit<RouteProps, 'component' | 'render'> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  component?: React.ComponentType<any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  render?: (props: any) => React.ReactNode;
}

const AdminAuthGuard: React.FC<AdminAuthGuardProps> = ({
  component: Component,
  render,
  ...rest
}) => {
  const { user, isAdmin } = useAuth();

  return (
    <Route
      {...rest}
      render={(props) => {
        if (!user || !isAdmin) {
          return (
            <Redirect
              to={{ pathname: '/login', state: { from: props.location } }}
            />
          );
        }

        // Use render prop if provided, otherwise use component
        return render ? (
          render(props)
        ) : Component ? (
          <Component {...props} />
        ) : null;
      }}
    />
  );
};

export default AdminAuthGuard;