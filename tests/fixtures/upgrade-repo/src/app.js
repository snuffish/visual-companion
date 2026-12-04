import express from "express";

export const app = express();

app.get("/users/:id", (req, res) => {
  res.json({ id: req.param("id") });
});

app.get("/files/*", (req, res) => {
  res.send(`file ${req.params[0]}`);
});
