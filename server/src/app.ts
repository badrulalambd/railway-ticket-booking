import express, { type Express, type Request, type Response } from 'express';
import router from './routes/index.js';
const app: Express = express();

//Ekhane ami router ke '/api/v1' path e mount korchi, mane jei route gula router e define kora ache, segula '/api/v1' er sathe access kora jabe. For example, jei route gula router e ache, segula '/api/v1/train' and '/api/v1/availability' er sathe access kora jabe.
app.use('/api/v1', router);


app.get('/', (req: Request, res: Response) => {
  res.send('Hello, Server is running fine!');
});

// app.listen(4000);

export default app;