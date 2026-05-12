export class User {
  constructor(public id: number, public name: string) {}

  greet(): string {
    return `hello ${this.name}`;
  }
}

export function makeUser(id: number, name: string): User {
  return new User(id, name);
}

export interface UserInput {
  id: number;
  name: string;
}
