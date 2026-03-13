import { Router, type IRouter } from "express";
import healthRouter from "./health";
import csRouter from "./cs";
import slackRouter from "./slack";

const router: IRouter = Router();

router.use(healthRouter);
router.use(csRouter);
router.use(slackRouter);

export default router;
