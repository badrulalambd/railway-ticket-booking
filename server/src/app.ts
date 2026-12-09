import express, { type Express, type Request, type Response } from 'express';
import router from './routes/index.js';
const app: Express = express();

app.use('/api/v1', router);


app.get('/', (req: Request, res: Response) => {
  res.send('Hello, Server is running fine!');
});

// app.listen(4000);

export default app;