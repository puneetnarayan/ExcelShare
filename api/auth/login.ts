import { toVercelHandler } from '../../server/http/route.js';
import { loginRoute } from '../../server/routes/auth.js';

export default toVercelHandler(loginRoute);
