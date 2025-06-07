/* eslint-disable @typescript-eslint/no-explicit-any */
import { Route, Redirect, RouteProps } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

export interface PrivateRouteProps
  extends Omit<RouteProps, 'component' | 'render'> {
  // Allow either component or render prop pattern
  component?: React.ComponentType<any>;
  render?: (props: any) => React.ReactNode;
  requiresPasswordProvider?: boolean;
}

const PrivateRoute: React.FC<PrivateRouteProps> = ({
  component: Component,
  render,
  requiresPasswordProvider = false,
  ...rest
}) => {
  const { user } = useAuth();
  const isGoogleUser = user?.providerData[0]?.providerId === 'google.com';

  return (
    <Route
      {...rest}
      render={(props) => {
        if (!user) {
          return (
            <Redirect
              to={{ pathname: '/login', state: { from: props.location } }}
            />
          );
        }

        if (requiresPasswordProvider && isGoogleUser) {
          return <Redirect to="/" />;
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

export default PrivateRoute;
