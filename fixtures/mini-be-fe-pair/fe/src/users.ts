export async function loadPets(): Promise<string[]> {
  const res = await fetch('/api/pets');
  return res.json();
}

export async function addPet(name: string): Promise<string> {
  const res = await fetch('/api/pets', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
  return res.text();
}
