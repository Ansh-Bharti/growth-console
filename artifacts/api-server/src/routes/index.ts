import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import credentialsRouter from "./credentials";
import runsRouter from "./runs";
import copyRouter from "./copy";
import campaignsRouter from "./campaigns";
import creativeRouter from "./creative";
import creativeImagesRouter from "./creative-images";
import intelRouter from "./intel";
import outreachRouter from "./outreach";
import debugRouter from "./debug";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(credentialsRouter);
router.use(runsRouter);
router.use(copyRouter);
router.use(campaignsRouter);
router.use(creativeRouter);
router.use(creativeImagesRouter);
router.use(intelRouter);
router.use(outreachRouter);
router.use(debugRouter);

export default router;
