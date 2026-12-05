import { toVercelHandler } from '../../server/http/route.js';
import { changePasswordRoute } from '../../server/routes/auth.js';

export default toVercelHandler(changePasswordRoute);
