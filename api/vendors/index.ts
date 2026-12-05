import { toVercelHandler } from '../../server/http/route.js';
import { vendorsRoute } from '../../server/routes/vendors.js';

export default toVercelHandler(vendorsRoute);
