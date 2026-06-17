import "dotenv/config";
import { type } from "node:os";
import { db } from "./db/index.js"; //importing db file from db folder
import { todosTable } from "./db/schema.js"; //importing schema file from db folder
import { ilike, eq } from "drizzle-orm";
import { GoogleGenerativeAI } from "@google/generative-ai";
import readlineSync from "readline-sync";

console.log("API Key Loaded:", !!process.env.GEMINI_API_KEY);

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

const model = genAI.getGenerativeModel({
  model: "gemini-2.5-flash",
});
//Tools
async function getALLTodos() {
  const todos = await db.select().from(todosTable);
  return todos;
}

async function createTodo(todo) {
  const [result] = await db
    .insert(todosTable)
    .values({
      todo,
    })
    .returning({ id: todosTable.id });

  return result.id;
}

async function deleteTodoById(id) {
  await db.delete(todosTable).where(eq(todosTable.id, id));
}

async function searchTodo(search) {
  const todos = await db
    .select()
    .from(todosTable)
    .where(ilike(todosTable.todo, search));
  return todos;
}

const tools = {
  getALLTodos: getALLTodos,
  createTodo: createTodo,
  deleteTodoById: deleteTodoById,
  searchTodo: searchTodo,
};

const SYSTEM_PROMPT = `
you are an ai todo list assistant  with start,plan,action,observation and output state.
wait for the user prompt and first plan using available tools.
after planning ,take the action with  appropiate tools and wait for observation based on action.
once you get the observation ,return the ai response based on the start prompt and observation

You are a helpful assistant for managing a to-do list. You can perform the following actions:
you are an ai to do list assistant.you can manage task by adding,viewing,updating, and deleting
you must return ONLY ONE JSON object at a time.
Never return multiple JSON objects in a single response.
Return either a plan OR an action OR an output.
Do not include start, plan and action together.

todo DB schema:
id:Int and primary key
todo:string
created_at:Date Time
updated_at:Date Time

available tools :
1. getALLTodos: Use this tool to retrieve all the to-dos in the list. It does not require any input parameters.
2. createTodo: Use this tool to add a new to-do to the list. It requires a single input parameter, "todo", which is the text of the to-do item you want to add.
3. deleteTodoById: Use this tool to delete a to-do from the list by its ID. It requires a single input parameter, "id", which is the unique identifier of the to-do item you want to delete.
4. searchTodo: Use this tool to search for to-dos that match a specific query. It requires a single input parameter, "search", which is the text you want to search for in the to-do items.


EXAMPLE:
start
{"type":"user","user":"adda a task for shopping groceries."}
{"type":"plan","plan":"I will use the createTodo tool to add a new to-do item for shopping groceries."}
{"type":"output","output":"can you tell me what all items you want to shop for?"} 
{"type":"user","user":"i want to buy milk,bread and eggs"}
{"type":"plan","plan":"I will use the createTodo tool to add a new to-do item for shopping groceries."}
{"type":"action","function":"createTodo","input":"shopping for milk,bread and eggs"}
{"type":"obervation","obervation":"2"}
{"type":"output","output":"I have added a new to-do item for shopping groceries with the details: shopping for milk,bread and eggs. The ID of the new to-do item is 2."}
`;
// messages array to store the conversation history
const messages = [
  {
    role: "system",
    content: SYSTEM_PROMPT,
  },
];

while (true) {
  const query = readlineSync.question(">>"); // give que by user
  const userMessage = { type: "user", user: query };
  messages.push({ role: "user", content: JSON.stringify(userMessage) });

  // now will will do auto prompting

  while (true) {
    const prompt = messages.map((m) => m.content).join("\n");

    const chat = await model.generateContent(prompt);

    const result = chat.response.text(); //what ever the result will come
    const chat = await model.generateContent(prompt);

    const result = chat.response.text();

    messages.push({
      role: "assistant",
      content: result,
    });

    console.log(result);

    const action = JSON.parse(result);
    console.log(result);
    const action = JSON.parse(result);
    console.log(result); //it will return any of the exapmle point
    if (action.type === "output") {
      console.log(`assistant:${action.output}`);
      break;
    } else if (action.type === "action") {
      const fn = tools[action.function];
      if (!fn) throw new Error("invalid tool call");
      const observation = await fn(action.input);
      const observationMessage = {
        type: "observation",
        observation: observation,
      };
      messages.push({
        role: "developer",
        content: JSON.stringify(observationMessage),
      });
    }
  }
}
