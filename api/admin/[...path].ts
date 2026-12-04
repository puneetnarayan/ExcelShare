import { toVercelHandler } from '../../server/http/route.js';
import { adminRouter } from '../../server/routes/admin.js';

export default toVercelHandler(adminRouter.route);
