import { AuthService } from './auth.service';

/**
 * docs/RESTOCK_EBAY_API.md promised canUpdateEbay on the login reply, but login built its
 * reply field by field and left it out (found 2026-12-15). It comes from getUserProfile,
 * which already applies the user's permission and the MOBILE_EBAY_UPDATES switch.
 */
const login = async (profile: any) => {
    const users: any = {
        logInUser: jest.fn().mockResolvedValue({ userId: 'u1', email: 'a@b.c', fname: 'A', lname: 'B', ...profile }),
        refreshLoginToken: jest.fn().mockResolvedValue({ refreshToken: 'r' }),
    };
    const jwt: any = { sign: jest.fn().mockReturnValue('t') };
    const reply: any = await new AuthService(jwt, users).login({ email: 'a@b.c', password: 'x' });
    return reply.data;
};

describe('login reply', () => {
    it('carries canUpdateEbay: true when the profile allows it', async () => {
        expect((await login({ canUpdateEbay: true })).canUpdateEbay).toBe(true);
    });

    it('carries canUpdateEbay: false when the profile does not', async () => {
        expect((await login({ canUpdateEbay: false })).canUpdateEbay).toBe(false);
    });

    it('is false, never missing, for a profile without it', async () => {
        const data = await login({});
        expect(data).toHaveProperty('canUpdateEbay', false);
    });

    it('keeps the fields the app already reads', async () => {
        expect(await login({ canUpdateEbay: true })).toMatchObject({ accessToken: 't', refreshToken: 'r', userId: 'u1', email: 'a@b.c' });
    });
});
