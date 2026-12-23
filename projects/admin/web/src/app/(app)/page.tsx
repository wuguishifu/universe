import { AccessRequests } from '../../modules/requests/access-requests';
import { UserList } from '../../modules/users/user-list';

export default function UsersPage() {
  return (
    <div className="space-y-10">
      <AccessRequests />
      <UserList />
    </div>
  );
}
