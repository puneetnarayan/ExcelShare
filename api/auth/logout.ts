import { toVercelHandler } from '../../server/http/route.js';
import { logoutRoute } from '../../server/routes/auth.js';

export default toVercelHandler(logoutRoute);
